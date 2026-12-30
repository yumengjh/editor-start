//! Documents of Yueditor as whole pages of HTML: made here, by the editor's own
//! renderer, which runs in QuickJS. What is seen is what the editor shows, in
//! light and dark, and the page needs no script and nothing from elsewhere but
//! the pictures the document itself names.
//!
//! ```no_run
//! use yueditor_render::{Document, Renderer};
//!
//! let renderer = Renderer::new(&[])?;
//! let blocks = r#"[{"id":"a","type":"paragraph","props":{},"content":[{"text":"你好"}]}]"#;
//! let html = renderer.page(&Document { blocks, title: "第一篇", ..Document::default() })?;
//! # Ok::<(), yueditor_render::Failure>(())
//! ```

use std::fmt::Write;
use std::sync::OnceLock;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use yueditor_script::{Scripts, Setup};

pub use yueditor_script::Failure;

const SCRIPT: &str = include_str!("../js/page.js");
const STYLE: &str = include_str!("../js/page.css");

const MAX_MEMORY: usize = 192 << 20;
const MAX_TIME: Duration = Duration::from_secs(10);
/// Pages are made now and then; the memory is not kept for long.
const REST: Duration = Duration::from_secs(30);

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Theme {
    /// As the reader's system.
    #[default]
    Auto,
    Light,
    Dark,
}

impl Theme {
    fn name(self) -> &'static str {
        match self {
            Self::Auto => "auto",
            Self::Light => "light",
            Self::Dark => "dark",
        }
    }
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Skin {
    #[default]
    FloatGlass,
    /// The editor's own.
    Plain,
}

/// The fonts that every device has something for. One that has to be sent
/// along is not in the page.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Font {
    #[default]
    Sans,
    Serif,
    Fangsong,
    Kai,
    Mono,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Indent {
    /// Only the first line of an indented paragraph.
    #[default]
    First,
    All,
}

/// How the page looks: as the editor's options and settings of the same names.
/// Also as JSON, in camel case, where everything may be left out.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Look {
    pub theme: Theme,
    pub skin: Skin,
    pub font: Font,
    pub paragraph_indent: Indent,
    /// A small gap between Chinese and Latin letters.
    pub spacing: bool,
    /// Of the text, in px: 12 to 32.
    pub text_size: f32,
    /// Of code blocks, in px: 9 to 24.
    pub code_size: f32,
    /// Long lines of code go on in the next one, where the block does not say.
    pub code_wrap: bool,
    pub code_line_numbers: bool,
}

impl Default for Look {
    fn default() -> Self {
        Self {
            theme: Theme::Auto,
            skin: Skin::FloatGlass,
            font: Font::Sans,
            paragraph_indent: Indent::First,
            spacing: true,
            text_size: 17.0,
            code_size: 13.5,
            code_wrap: false,
            code_line_numbers: false,
        }
    }
}

#[derive(Debug, Clone)]
pub struct Document<'a> {
    /// The blocks as JSON, as the editor gives them. Pictures and attachments
    /// are where their addresses say; beside the page is fine, too.
    pub blocks: &'a str,
    /// Of the page, for the tab and for search engines. The text has its own.
    pub title: &'a str,
    /// Of what the plugins write, and for the browser: `zh`, `en`.
    pub language: &'a str,
    pub look: Look,
}

impl Default for Document<'_> {
    fn default() -> Self {
        Self { blocks: "[]", title: "", language: "zh", look: Look::default() }
    }
}

/// Changes whenever a page may come out differently: for whoever keeps pages,
/// to make them again.
pub fn version() -> &'static str {
    static VERSION: OnceLock<String> = OnceLock::new();
    VERSION.get_or_init(|| {
        let made = Sha256::new().chain_update(SCRIPT).chain_update(STYLE).chain_update(include_str!("lib.rs"));
        made.finalize().iter().take(8).fold(String::new(), |mut text, byte| {
            let _ = write!(text, "{byte:02x}");
            text
        })
    })
}

/// Makes one page after the other. Every call blocks: not for the threads of
/// an async runtime.
pub struct Renderer {
    scripts: Scripts,
}

impl Renderer {
    /// It knows the editor's blocks, timetables, boards and dated to-dos.
    /// `plugins` are scripts for more: `yueditorPage.installPlugin({ name, blocks })`.
    pub fn new(plugins: &[&str]) -> Result<Self, Failure> {
        let scripts = Scripts::new(Setup {
            name: "yueditor-render",
            scripts: std::iter::once(SCRIPT).chain(plugins.iter().copied()).map(Into::into).collect(),
            global: "yueditorPage",
            threads: 1,
            memory: MAX_MEMORY,
            time: MAX_TIME,
            rest: Some(REST),
        })?;
        Ok(Self { scripts })
    }

    /// The whole page, with its stylesheet inside.
    pub fn page(&self, document: &Document) -> Result<String, Failure> {
        let Document { title, language, look, .. } = document;
        let body = self.body(document)?;
        let theme = look.theme.name();
        let skin = if look.skin == Skin::FloatGlass { " data-skin=\"float-glass\"" } else { "" };
        let scheme = if look.theme == Theme::Auto { "light dark" } else { theme };
        let (text, code) = (within(look.text_size, 12.0, 32.0, 17.0), within(look.code_size, 9.0, 24.0, 13.5));
        Ok(format!(
            "<!DOCTYPE html>\n<html lang=\"{language}\">\n<head>\n<meta charset=\"utf-8\">\n\
             <meta name=\"viewport\" content=\"width=device-width, initial-scale=1, viewport-fit=cover\">\n\
             <meta name=\"color-scheme\" content=\"{scheme}\">\n<title>{title}</title>\n<style>{STYLE}</style>\n</head>\n\
             <body{skin} data-theme=\"{theme}\" style=\"--page-text:{text}px;--fo-code-size:{code}px\">\n{body}\n</body>\n</html>\n",
            language = escaped(language),
            title = escaped(title),
        ))
    }

    fn body(&self, document: &Document) -> Result<String, Failure> {
        #[derive(Serialize)]
        #[serde(rename_all = "camelCase")]
        struct Code {
            wrap: bool,
            line_numbers: bool,
        }
        #[derive(Serialize)]
        #[serde(rename_all = "camelCase")]
        struct Options {
            theme: Theme,
            font: Font,
            paragraph_indent: Indent,
            typography: bool,
            code_block: Code,
        }
        let Document { blocks, language, look, .. } = document;
        let options = Options {
            theme: look.theme,
            font: look.font,
            paragraph_indent: look.paragraph_indent,
            typography: look.spacing,
            code_block: Code { wrap: look.code_wrap, line_numbers: look.code_line_numbers },
        };
        let json = |error: serde_json::Error| {
            debug_assert!(false, "{error}");
            Failure::Failed
        };
        // What is not one JSON value would be read as more than the blocks.
        serde_json::from_str::<serde::de::IgnoredAny>(blocks).map_err(|_| Failure::Failed)?;
        let input = format!(
            r#"{{"blocks":{blocks},"language":{},"look":{}}}"#,
            serde_json::to_string(language).map_err(json)?,
            serde_json::to_string(&options).map_err(json)?,
        );
        let html = self.scripts.call("page", input)?;
        serde_json::from_str(&html).map_err(|_| Failure::Failed)
    }
}

fn within(value: f32, least: f32, most: f32, usual: f32) -> f32 {
    if value.is_finite() {
        value.clamp(least, most)
    } else {
        usual
    }
}

fn escaped(text: &str) -> String {
    text.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}
