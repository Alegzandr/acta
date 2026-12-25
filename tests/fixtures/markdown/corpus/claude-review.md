Review of `crates/acta-app/src/markdown_view.rs`	(tab here)

**Summary**: two issues, one nit.

1) Footnote numbering restarts per block.
2) The `_private` helper is called from `src/main.rs#L10`.
   ```text
   called at main.rs:10
   ```
3) Nit: `a | b` in a table cell needs `\|`.

> Quote with a list:
> - first
> - second
>
> > nested quote

Setext heading
==============

Another one
-----------

Text with ~~strike~~, ~single~, ***both***, __strong__ and _em_ inside_words_here.
Math $x^2$ and $$y$$ stay as typed; costs $5 and $10.

    
Line with only spaces above.
