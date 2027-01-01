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
/// Only on pages with formulas or diagrams.
const MATH_STYLE: &str = include_str!("../js/math.css");
const MERMAID_STYLE: &str = include_str!("../js/mermaid.css");
const MATH_FONTS: &str = include_str!("../js/math-fonts.json");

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
    /// One font for Chinese and Latin letters.
    Pingfang,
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
    /// Of headings: 300, 400, 500 or 700. Another is as the last.
    pub heading_weight: u16,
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
            heading_weight: 700,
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
        let made = [MATH_STYLE, MERMAID_STYLE, MATH_FONTS].iter().fold(made, |made, part| made.chain_update(part));
        let made = made.chain_update(&*yueditor_script::mermaid().script);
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
    /// It knows the editor's blocks, timetables, boards, dated to-dos, formulas
    /// and Mermaid diagrams.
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
            libraries: vec![yueditor_script::mermaid()],
        })?;
        Ok(Self { scripts })
    }

    /// The whole page, with its stylesheet inside.
    pub fn page(&self, document: &Document) -> Result<String, Failure> {
        let Document { title, language, look, .. } = document;
        let body = self.body(document)?;
        let more = styles(&body);
        let theme = look.theme.name();
        let skin = if look.skin == Skin::FloatGlass { " data-skin=\"float-glass\"" } else { "" };
        let scheme = if look.theme == Theme::Auto { "light dark" } else { theme };
        let (text, code) = (within(look.text_size, 12.0, 32.0, 17.0), within(look.code_size, 9.0, 24.0, 13.5));
        Ok(format!(
            "<!DOCTYPE html>\n<html lang=\"{language}\">\n<head>\n<meta charset=\"utf-8\">\n\
             <meta name=\"viewport\" content=\"width=device-width, initial-scale=1, viewport-fit=cover\">\n\
             <meta name=\"color-scheme\" content=\"{scheme}\">\n<title>{title}</title>\n<style>{STYLE}{more}</style>\n</head>\n\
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
            heading_weight: u16,
            typography: bool,
            code_block: Code,
        }
        let Document { blocks, language, look, .. } = document;
        let options = Options {
            theme: look.theme,
            font: look.font,
            paragraph_indent: look.paragraph_indent,
            heading_weight: look.heading_weight,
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

/// What the blocks of this page need besides, with the fonts of its formulas:
/// each is only there when something is written in it.
fn styles(body: &str) -> String {
    #[derive(Deserialize)]
    struct Face {
        /// Any of these in the markup; none: it is always needed.
        when: Vec<String>,
        face: String,
    }
    static FACES: OnceLock<Vec<Face>> = OnceLock::new();
    let mut more = String::new();
    // In the text of a document a quotation mark is escaped.
    if body.contains("class=\"katex") {
        let faces = FACES.get_or_init(|| serde_json::from_str(MATH_FONTS).unwrap_or_default());
        for Face { when, face } in faces {
            if when.is_empty() || when.iter().any(|class| body.contains(class.as_str())) {
                more.push_str(face);
            }
        }
        more.push_str(MATH_STYLE);
    } else if body.contains("class=\"fo-math") {
        more.push_str(MATH_STYLE);
    }
    if body.contains("class=\"fo-mermaid") {
        more.push_str(MERMAID_STYLE);
    }
    more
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
