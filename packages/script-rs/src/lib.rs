//! Scripts of the editor, run in QuickJS: whatever is to be the same in a
//! browser and on a server is written once. They have no network, no files and
//! no timers, and what a document holds is only ever data to them.
//!
//! A script leaves one global object, whose functions take and give JSON:
//!
//! ```js
//! var poll = { count: (blocks) => blocks.length };
//! ```
//!
//! What QuickJS lacks of a browser is in `js/globals.js`, which the bundle of
//! the first script begins with; this crate gives it `native`.

use std::cell::{Cell, RefCell};
use std::collections::HashSet;
use std::fmt;
use std::rc::Rc;
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, Instant};

use rquickjs::{qjs, Context, Ctx, Exception, Function, Object, Runtime, TypedArray, Value};

/// Of a thread, and how much of it the scripts may use.
const STACK: usize = 4 << 20;
const MAX_STACK: usize = 1 << 20;

#[derive(Debug, Clone)]
pub struct Setup {
    /// Of the threads, for whoever looks at them.
    pub name: &'static str,
    /// Run one after the other, before anything is called.
    pub scripts: Vec<Arc<str>>,
    /// The object whose functions are called.
    pub global: &'static str,
    /// So many calls run at once; the others wait.
    pub threads: usize,
    /// Bytes for each thread.
    pub memory: usize,
    /// For one call, and for loading each script.
    pub time: Duration,
    /// Without work for so long, a thread gives its memory back and loads the
    /// scripts again when it is needed. `None`: it keeps them, unless one of the
    /// `libraries` was loaded: then it is a minute.
    pub rest: Option<Duration>,
    /// What few calls need: loaded when a script asks for it.
    pub libraries: Vec<Library>,
}

/// A large script that is only run once another one says `loadLibrary(name)`.
/// If what the script comes to is a promise, that is kept by then.
#[derive(Debug, Clone)]
pub struct Library {
    pub name: &'static str,
    pub script: Arc<str>,
    /// Bytes that a thread may use besides [`Setup::memory`].
    pub memory: usize,
}

/// The one that draws the diagrams of `@yumg/yuemermaid`: all of Mermaid, as
/// `yueditorMermaid`. `js/build.mjs` makes it.
pub fn mermaid() -> Library {
    Library { name: "mermaid", script: include_str!("../js/mermaid.js").into(), memory: 96 << 20 }
}

/// How long a library is kept without work.
const LIBRARY_REST: Duration = Duration::from_secs(60);
/// How long one may take to run, whatever a call may.
const LIBRARY_TIME: Duration = Duration::from_secs(20);

/// What went wrong, without the words of the script: they may quote the document.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Failure {
    /// It took too much memory, stack or time.
    TooLarge,
    /// The script at this place of [`Setup::scripts`] does not load.
    Load(usize),
    /// It threw, or there is no such function.
    Failed,
    /// The threads could not be started, or are gone.
    Threads,
}

impl fmt::Display for Failure {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::TooLarge => f.write_str("the document is too large to be read"),
            Self::Load(at) => write!(f, "script {at} does not load"),
            Self::Failed => f.write_str("a script of the editor failed"),
            Self::Threads => f.write_str("the threads of the scripts are gone"),
        }
    }
}

impl std::error::Error for Failure {}

/// Runs the scripts, for any number of threads at once: they wait for each
/// other. The engine cannot be passed around, so it lives on threads of its
/// own, that end with this. They have the stack the engine needs, too, whatever
/// the one of the caller is.
///
/// Every call blocks: not for the threads of an async runtime.
pub struct Scripts {
    jobs: Sender<Job>,
}

struct Job {
    function: &'static str,
    input: String,
    answer: Sender<Result<String, Failure>>,
}

impl Scripts {
    /// The scripts load with the first call.
    pub fn new(setup: Setup) -> Result<Self, Failure> {
        let (jobs, waiting) = channel();
        let waiting = Arc::new(Mutex::new(waiting));
        let setup = Arc::new(setup);
        for _ in 0..setup.threads.max(1) {
            let (waiting, setup) = (waiting.clone(), setup.clone());
            std::thread::Builder::new()
                .name(setup.name.into())
                .stack_size(STACK)
                .spawn(move || work(&waiting, &setup))
                .map_err(|_| Failure::Threads)?;
        }
        Ok(Self { jobs })
    }

    /// `input` and what comes back are JSON; nothing at all is an empty text.
    pub fn call(&self, function: &'static str, input: String) -> Result<String, Failure> {
        let (answer, answered) = channel();
        self.jobs.send(Job { function, input, answer }).map_err(|_| Failure::Threads)?;
        answered.recv().map_err(|_| Failure::Threads)?
    }
}

fn work(waiting: &Mutex<Receiver<Job>>, setup: &Arc<Setup>) {
    let mut engine: Option<Engine> = None;
    loop {
        let job = {
            let waiting = waiting.lock().unwrap_or_else(PoisonError::into_inner);
            match engine.as_ref().and_then(|engine| engine.rest(setup)) {
                Some(rest) => waiting.recv_timeout(rest),
                None => waiting.recv().map_err(RecvTimeoutError::from),
            }
        };
        let Job { function, input, answer } = match job {
            Ok(job) => job,
            Err(RecvTimeoutError::Timeout) => {
                engine = None;
                continue;
            }
            Err(RecvTimeoutError::Disconnected) => return,
        };
        let result = match engine.take().map_or_else(|| Engine::new(setup), Ok) {
            Ok(ready) => {
                let result = ready.call(setup.global, function, input);
                // One that failed may be out of memory, or stopped halfway.
                if result.is_ok() {
                    engine = Some(ready);
                }
                result
            }
            Err(failure) => Err(failure),
        };
        // Whoever asked may be gone.
        let _ = answer.send(result);
    }
}

struct Engine {
    context: Context,
    time: Duration,
    /// When what runs has to be done.
    end: Rc<Cell<Instant>>,
    /// Whether there is a library in it.
    large: Rc<Cell<bool>>,
}

impl Engine {
    fn new(setup: &Arc<Setup>) -> Result<Self, Failure> {
        let runtime = Runtime::new().map_err(|_| Failure::Threads)?;
        runtime.set_memory_limit(setup.memory);
        runtime.set_max_stack_size(MAX_STACK);
        let end = Rc::new(Cell::new(Instant::now() + setup.time));
        let until = end.clone();
        runtime.set_interrupt_handler(Some(Box::new(move || Instant::now() >= until.get())));
        let context = Context::full(&runtime).map_err(|_| Failure::Threads)?;
        let large = Rc::new(Cell::new(false));
        let engine = Self { context, time: setup.time, end: end.clone(), large: large.clone() };
        engine.run(Failure::Load(0), |ctx| {
            let native = native(ctx)?;
            native.set("load", Function::new(ctx.clone(), loader(setup.clone(), large, end))?)?;
            ctx.globals().set("native", native)
        })?;
        for (at, script) in setup.scripts.iter().enumerate() {
            engine.run(Failure::Load(at), |ctx| ctx.eval::<(), _>(&**script))?;
        }
        Ok(engine)
    }

    fn rest(&self, setup: &Setup) -> Option<Duration> {
        setup.rest.or_else(|| self.large.get().then_some(LIBRARY_REST))
    }

    fn call(&self, global: &str, function: &str, input: String) -> Result<String, Failure> {
        self.run(Failure::Failed, |ctx| {
            let object: Object = ctx.globals().get(global)?;
            // Read from its bytes: as a string in there it would count twice.
            let input = ctx.json_parse(input)?;
            let output: Value = object.get::<_, Function>(function)?.call((input,))?;
            ctx.json_stringify(output)?.map_or_else(|| Ok(String::new()), |json| json.to_string())
        })
    }

    fn run<T>(&self, failed: Failure, body: impl FnOnce(&Ctx) -> rquickjs::Result<T>) -> Result<T, Failure> {
        self.end.set(Instant::now() + self.time);
        self.context.with(|ctx| {
            body(&ctx).map_err(|error| {
                let late = Instant::now() >= self.end.get();
                if late || is_limit(&ctx, &error) {
                    Failure::TooLarge
                } else {
                    failed
                }
            })
        })
    }
}

/// Out of memory, or of stack.
fn is_limit(ctx: &Ctx, error: &rquickjs::Error) -> bool {
    if !error.is_exception() {
        return matches!(error, rquickjs::Error::Allocation);
    }
    let thrown = ctx.catch();
    // Without the memory for an error it throws null.
    let message = thrown.as_exception().and_then(Exception::message);
    thrown.is_null() || matches!(message.as_deref(), Some("out of memory" | "Maximum call stack size exceeded"))
}

/// The memory limit, from inside: `Runtime` cannot be asked while it runs.
fn allow(ctx: &Ctx, memory: usize) {
    let limit = memory.try_into().unwrap_or(qjs::size_t::MAX);
    // SAFETY: the context is alive while there is a `Ctx`, and with it its
    // runtime; the call sets one number in there.
    unsafe { qjs::JS_SetMemoryLimit(qjs::JS_GetRuntime(ctx.as_raw().as_ptr()), limit) };
}

/// Runs a library, the first time that it is asked for.
///
/// Its time is not that of the document which happens to be the first: on a slow
/// machine there would be none left for that.
fn loader(
    setup: Arc<Setup>,
    large: Rc<Cell<bool>>,
    end: Rc<Cell<Instant>>,
) -> impl Fn(Ctx<'_>, String) -> rquickjs::Result<()> {
    let loaded = RefCell::new(HashSet::new());
    move |ctx, name| {
        let Some(library) = setup.libraries.iter().find(|library| library.name == name) else {
            return Err(Exception::throw_message(&ctx, "no such library"));
        };
        if !loaded.borrow_mut().insert(library.name) {
            return Ok(());
        }
        large.set(true);
        let memory = setup.libraries.iter().filter(|it| loaded.borrow().contains(it.name)).map(|it| it.memory);
        allow(&ctx, setup.memory + memory.sum::<usize>());
        let begun = Instant::now();
        let left = end.get().saturating_duration_since(begun);
        end.set(begun + LIBRARY_TIME);
        if let Some(promise) = ctx.eval::<Value, _>(&*library.script)?.into_promise() {
            promise.finish::<()>()?;
        }
        end.set(Instant::now() + left);
        Ok(())
    }
}

/// What `js/globals.js` makes the missing globals of.
fn native<'js>(ctx: &Ctx<'js>) -> rquickjs::Result<Object<'js>> {
    fn random(ctx: Ctx<'_>, length: usize) -> rquickjs::Result<TypedArray<'_, u8>> {
        // As much as a browser gives at once.
        let mut bytes = vec![0; length.min(65536)];
        getrandom::fill(&mut bytes).map_err(|_| Exception::throw_message(&ctx, "no randomness"))?;
        TypedArray::new(ctx, bytes)
    }
    fn encode(ctx: Ctx<'_>, text: String) -> rquickjs::Result<TypedArray<'_, u8>> {
        TypedArray::new(ctx, text)
    }
    let native = Object::new(ctx.clone())?;
    native.set("random", Function::new(ctx.clone(), random)?)?;
    native.set("encode", Function::new(ctx.clone(), encode)?)?;
    Ok(native)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scripts(scripts: &[&str], more: impl FnOnce(&mut Setup)) -> Scripts {
        let mut setup = Setup {
            name: "test",
            scripts: scripts.iter().map(|&text| text.into()).collect(),
            global: "it",
            threads: 1,
            memory: 16 << 20,
            time: Duration::from_millis(500),
            rest: None,
            libraries: Vec::new(),
        };
        more(&mut setup);
        Scripts::new(setup).unwrap()
    }
    const IT: &str = "var count = 0; var it = {
        same: (value) => value, next: () => ++count, none() {}, wrong() { throw new Error('secret words'); },
        forever() { for (;;); }, much() { const all = []; for (;;) all.push(new Uint8Array(65536)); },
    };";

    #[test]
    fn json_goes_in_and_comes_out() {
        let it = scripts(&[IT, "it.more = (n) => n + 1;"], |_| {});
        assert_eq!(it.call("same", r#"{"text":"课表 \"1\""}"#.into()).unwrap(), r#"{"text":"课表 \"1\""}"#);
        assert_eq!(it.call("more", "1".into()).unwrap(), "2");
        assert_eq!(it.call("none", "1".into()).unwrap(), "");
    }

    #[test]
    fn what_goes_wrong_ends_there() {
        let it = scripts(&[IT], |_| {});
        assert_eq!(it.call("wrong", "1".into()), Err(Failure::Failed));
        assert_eq!(it.call("missing", "1".into()), Err(Failure::Failed));
        assert_eq!(it.call("forever", "1".into()), Err(Failure::TooLarge));
        assert_eq!(it.call("much", "1".into()), Err(Failure::TooLarge));
        assert_eq!(it.call("same", "1".into()).unwrap(), "1");
        assert_eq!(scripts(&[IT, "}"], |_| {}).call("same", "1".into()), Err(Failure::Load(1)));
    }

    #[test]
    fn a_library_comes_when_it_is_asked_for() {
        const ASKS: &str =
            "var { load } = native; it.has = () => typeof big; it.ask = (name) => (load(name), big.done);";
        const BIG: &str =
            "var big = { done: 0 }; Promise.resolve().then(() => big.done++).then(() => { big.done++; });";
        let it = scripts(&[IT, ASKS], |setup| {
            setup.libraries = vec![Library { name: "big", script: BIG.into(), memory: 1 << 20 }];
        });
        assert_eq!(it.call("has", "1".into()).unwrap(), r#""undefined""#);
        assert_eq!(it.call("ask", r#""big""#.into()).unwrap(), "2");
        // What it needs is allowed with it, and not before.
        const FILLS: &str = "it.fill = (load) => { if (load) ask(); return new Uint8Array(12 << 20).length; }; const { load: get } = native; const ask = () => get('big');";
        let small = |setup: &mut Setup| {
            setup.memory = 8 << 20;
            setup.libraries = vec![Library { name: "big", script: BIG.into(), memory: 16 << 20 }];
        };
        assert_eq!(scripts(&[IT, FILLS], small).call("fill", "false".into()), Err(Failure::TooLarge));
        assert!(scripts(&[IT, FILLS], small).call("fill", "true".into()).is_ok());
        // Nor is its time taken from what asked for it, which has its own as before.
        const WAITS: &str = "it.wait = (ms) => { ask(); const end = Date.now() + ms; while (Date.now() < end); return 1; }; const { load: get } = native; const ask = () => get('slow');";
        const SLOW: &str = "{ const end = Date.now() + 400; while (Date.now() < end); }";
        let slow = |setup: &mut Setup| {
            setup.time = Duration::from_millis(200);
            setup.libraries = vec![Library { name: "slow", script: SLOW.into(), memory: 0 }];
        };
        assert!(scripts(&[IT, WAITS], slow).call("wait", "1".into()).is_ok());
        assert_eq!(scripts(&[IT, WAITS], slow).call("wait", "1000".into()), Err(Failure::TooLarge));
        // Once only.
        assert_eq!(it.call("ask", r#""big""#.into()).unwrap(), "2");
        assert_eq!(it.call("ask", r#""small""#.into()), Err(Failure::Failed));
    }

    #[test]
    fn rests_when_there_is_nothing_to_do() {
        let next = |rest| {
            let it = scripts(&[IT], |setup| setup.rest = rest);
            it.call("next", "1".into()).unwrap();
            std::thread::sleep(Duration::from_millis(120));
            it.call("next", "1".into()).unwrap()
        };
        assert_eq!(next(None), "2");
        // It began anew.
        assert_eq!(next(Some(Duration::from_millis(20))), "1");
    }
}
