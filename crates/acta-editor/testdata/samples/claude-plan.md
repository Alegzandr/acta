---
title: Installer plan
owner: Alexandre
---

# Installer plan

> [!IMPORTANT]
> Builds stay unsigned (ADR 0004). Tell Alexandre before changing that.

## Steps

1. Build the release with `cargo build --release`.
2. Package it:
   1. Run `vpk pack` with the **pinned** version.
   2. Check the feed:
      - `RELEASES` lists the new version
      - the delta is *smaller* than the full package
3. Upload.

- [x] Spec written
- [ ] Installer tested on Windows 11
  - [ ] per-user path
- [X] Notes drafted

| Platform | Status | Notes |
|:---------|:------:|------:|
| Windows  | ready  | silent, per user<br>no admin |
| macOS    | beta   | `.dmg` only |
| Linux    | —      | AppImage? [^1] |

```rust
fn main() {
    let very_long_line = "this line is deliberately longer than eighty columns so that the block scrolls sideways";
    println!("{very_long_line}");
}
```

```diff
- old
+ new
```

<!-- reviewer: check the table -->
<details>
<summary>Raw log</summary>

Not rendered.
</details>

Trailing spaces for a hard break  
and a backslash break\
and an escaped \*star\* with an entity &amp; a dash &#8212; done.

See [the ADR][adr], <https://acta.example/docs>, www.example.com and alexandre@example.com.

* star bullet
+ plus bullet

    indented code

***

[adr]: https://acta.example/adr/0004 "ADR 0004"
[^1]: Not decided yet.
