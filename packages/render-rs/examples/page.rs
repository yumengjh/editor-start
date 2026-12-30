//! Blocks as JSON in, a page out:
//! `cargo run --release --example page -- "The title" '{"font":"kai"}' < blocks.json > page.html`

use std::io::{read_to_string, stdin};
use std::time::Instant;

use yueditor_render::{Document, Renderer};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut args = std::env::args().skip(1);
    let title = args.next().unwrap_or_default();
    let look = serde_json::from_str(&args.next().unwrap_or("{}".into()))?;
    let blocks = read_to_string(stdin())?;
    let renderer = Renderer::new(&[])?;
    let begun = Instant::now();
    let html = renderer.page(&Document { blocks: &blocks, title: &title, look, ..Document::default() })?;
    eprintln!("{} KB in {:?}", html.len() >> 10, begun.elapsed());
    print!("{html}");
    Ok(())
}
