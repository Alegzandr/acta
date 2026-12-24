//! The page grid (docs/design/layout.md 4.2.2): whether a page is fitted
//! to its page group as regions or stacked as one scrolling column, its
//! column widths, the measure of its prose, and how a column's height is
//! split between its regions. Pure arithmetic on effective px, so the
//! rules are tested without a window.

use crate::type_scale::TextSize;

/// Under this group width a page is stacked.
pub const FIT_MIN_WIDTH: f32 = 960.;
/// Under this group height (under its tab bar) a page is stacked.
pub const FIT_MIN_HEIGHT: f32 = 600.;
/// From this group width a fitted page takes three columns.
pub const THREE_COLUMNS_FROM: f32 = 1400.;
/// Under this group width a stacked page pads 16 a side, else 32
/// (workbench.md 4.8.8).
pub const NARROW_GROUP: f32 = 452.;
/// The least height a column's flexible region keeps when the column
/// overflows (4.2.2, Region heights, step 4).
pub const FLEX_MIN: f32 = 160.;

/// The measure of running prose, in em of the text's own size
/// (typography.md 3.3): about 75 characters a line at every size.
const MEASURE_EM: f32 = 34.;

/// The measure (typography.md 3.3): running prose never wraps wider than
/// 34 em of the reading size (476, 510 or 578).
pub fn measure(size: TextSize) -> f32 {
    MEASURE_EM * size.reading().0.0
}

/// The measure of `type.ui` text that wraps to several lines (the text of
/// a question): 476 at every Text size, which `type.ui` ignores.
pub fn ui_measure() -> f32 {
    MEASURE_EM * crate::type_scale::UI.size
}

/// The measure of a document's text: 34 em of `type.document` (510, 544
/// or 612).
pub fn document_measure(size: TextSize) -> f32 {
    MEASURE_EM * size.reading().1.0
}

/// The widest a stacked column gets: stacked pages exist under 960, with
/// 32 of padding a side (4.2.2, Stacked layout). Pages not yet fitted
/// keep it in a wider group.
pub const STACKED_MAX: f32 = FIT_MIN_WIDTH - 2. * 32.;

/// The pages laid out on the grid so far; the others stay stacked until
/// their arrangement is built (4.2.2, Build order 6).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum GridPage {
    Topic,
    Epic,
    Project,
    /// The Vault page: the table, then the reader (two columns at every
    /// fitted width).
    Vault,
    /// A vault entry: Properties and Secrets, then what Claude Code may do
    /// with it and its activity.
    VaultEntry,
    /// The capture editor and the open notes, then the filed ones (two
    /// columns at every fitted width).
    Inbox,
    /// The knowledge base: the list, then its reader (two columns at every
    /// fitted width).
    Knowledge,
    /// The contact page: who they are, then what is open with them; in
    /// three columns the questions and the things to report each have one.
    Contact,
    /// The contacts: the list, then its reader; in three columns the
    /// reader takes the contact page's regions in two of them.
    Contacts,
    /// A meeting transcript: its text, then its properties and what came
    /// out of it (two columns at every fitted width).
    Transcript,
    /// A page that is one list, the whole width at every fitted size: the
    /// questions, the trash, the keyboard shortcuts.
    List,
    /// Settings: its sections in two equal columns, three from 1500.
    Settings,
    /// A document or memory: its body beside its properties, contents and
    /// history; in three columns the contents are the first.
    Document,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Layout {
    /// One scrolling column: its side padding and its width.
    Stacked { padding: f32, column: f32 },
    /// Regions in columns: the width of each column, left to right, which
    /// add up to the group's width.
    Fitted { columns: Vec<f32> },
}

#[derive(Clone, Debug, PartialEq)]
pub struct Grid {
    pub layout: Layout,
    /// The widest running prose wraps, at the Text size in force.
    pub measure: f32,
}

#[cfg(test)]
impl Grid {
    /// How many columns a fitted page has (0 when stacked).
    pub fn columns(&self) -> usize {
        match &self.layout {
            Layout::Stacked { .. } => 0,
            Layout::Fitted { columns } => columns.len(),
        }
    }
}

/// The layout of `page` in a page group `p` wide and `h` high (effective
/// px, under its tab bar) at the Text size `size`.
pub fn decide(page: GridPage, p: f32, h: f32, size: TextSize) -> Grid {
    let measure = measure(size);
    let layout = if p < FIT_MIN_WIDTH || h < FIT_MIN_HEIGHT {
        let padding = if p < NARROW_GROUP { 16. } else { 32. };
        Layout::Stacked {
            padding,
            column: (p - 2. * padding).max(0.).min(measure),
        }
    } else {
        Layout::Fitted {
            columns: column_widths(page, p, p >= THREE_COLUMNS_FROM),
        }
    };
    Grid { layout, measure }
}

/// The columns of a fitted page (4.2.2, Arrangement of each page), whole
/// px: the first takes its share of `p` within its limits, the rest is
/// shared by the others.
/// The width from which Settings stands in three columns.
const SETTINGS_THREE_FROM: f32 = 1500.;

fn column_widths(page: GridPage, p: f32, three: bool) -> Vec<f32> {
    match page {
        GridPage::List => vec![p],
        // Halves; from 1500, thirds.
        GridPage::Settings => {
            let n = if p >= SETTINGS_THREE_FROM { 3 } else { 2 };
            let each = (p / n as f32).floor();
            let mut widths = vec![each; n];
            widths[n - 1] = p - each * (n - 1) as f32;
            widths
        }
        // B, clamp(36% of P, 360, 480), beside the rest; in three, C,
        // clamp(26% of P, 360, 520), beside A and B, halves of the rest.
        GridPage::Topic => {
            if three {
                let c = clamp_share(p, 0.26, 360., 520.);
                let a = ((p - c) / 2.).floor();
                vec![a, p - c - a, c]
            } else {
                let b = clamp_share(p, 0.36, 360., 480.);
                vec![p - b, b]
            }
        }
        // A, clamp(34% of P, 360, 440), then the rest; in three, A,
        // clamp(26% of P, 380, 480), then B and C halves.
        GridPage::Epic | GridPage::Project => {
            if three {
                let a = clamp_share(p, 0.26, 380., 480.);
                let b = ((p - a) / 2.).floor();
                vec![a, b, p - a - b]
            } else {
                let a = clamp_share(p, 0.34, 360., 440.);
                vec![a, p - a]
            }
        }
        // A the rest, B clamp(40% of P, 420, 560).
        GridPage::Vault => {
            let b = clamp_share(p, 0.40, 420., 560.);
            vec![p - b, b]
        }
        // A the rest, B clamp(40% of P, 400, 640).
        GridPage::VaultEntry => {
            let b = clamp_share(p, 0.40, 400., 640.);
            vec![p - b, b]
        }
        // A clamp(45% of P, 560, 720), B the rest.
        GridPage::Inbox => {
            let a = clamp_share(p, 0.45, 560., 720.);
            vec![a, p - a]
        }
        // A the rest, B clamp(32% of P, 320, 440); in three, A clamp(16%
        // of P, 220, 300), B the rest, C clamp(24% of P, 340, 440).
        GridPage::Document => {
            if three {
                let a = clamp_share(p, 0.16, 220., 300.);
                let c = clamp_share(p, 0.24, 340., 440.);
                vec![a, p - a - c, c]
            } else {
                let b = clamp_share(p, 0.32, 320., 440.);
                vec![p - b, b]
            }
        }
        // A clamp(40% of P, 360, 520), B the rest; in three, A clamp(28%
        // of P, 360, 480), then B and C halves.
        GridPage::Contact => {
            if three {
                let a = clamp_share(p, 0.28, 360., 480.);
                let b = ((p - a) / 2.).floor();
                vec![a, b, p - a - b]
            } else {
                let a = clamp_share(p, 0.40, 360., 520.);
                vec![a, p - a]
            }
        }
        // A clamp(34% of P, 320, 440), B the rest; in three, A clamp(24%
        // of P, 320, 440), B clamp(26% of P, 360, 440), C the rest.
        GridPage::Contacts => {
            if three {
                let a = clamp_share(p, 0.24, 320., 440.);
                let b = clamp_share(p, 0.26, 360., 440.);
                vec![a, b, p - a - b]
            } else {
                let a = clamp_share(p, 0.34, 320., 440.);
                vec![a, p - a]
            }
        }
        // A the rest, B clamp(34% of P, 360, 480).
        GridPage::Transcript => {
            let b = clamp_share(p, 0.34, 360., 480.);
            vec![p - b, b]
        }
        // A the rest, B clamp(45% of P, 480, 720).
        GridPage::Knowledge => {
            let b = clamp_share(p, 0.45, 480., 720.);
            vec![p - b, b]
        }
    }
}

/// The two-column arrangement of `page` in a group `p` wide: what a page
/// with nothing for one of three columns takes (4.2.2, Little content).
pub fn two_columns(page: GridPage, p: f32) -> Vec<f32> {
    column_widths(page, p, false)
}

fn clamp_share(p: f32, share: f32, min: f32, max: f32) -> f32 {
    (p * share).clamp(min, max).round()
}

/// What a region asks of its column's height, from the measure pass.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Need {
    /// Its content height, padding and header row included.
    pub content: f32,
    /// The most it takes when the column overflows (`≤ n%` of the
    /// column), in px; `None` never capped (Properties).
    pub cap: Option<f32>,
    /// The least it shrinks to: its header plus 3 rows or lines.
    pub floor: f32,
    /// The column's flexible region, which takes the rest.
    pub flex: bool,
    /// Prose (description, current state): never under its floor.
    pub prose: bool,
}

/// Splits a column `r` high between its regions, top to bottom (4.2.2,
/// Region heights): the flexible one (else the last) takes what the others
/// leave. `None` when the regions cannot keep their floors and leave the
/// flexible region 160: the page is then stacked.
pub fn split_column(r: f32, needs: &[Need]) -> Option<Vec<f32>> {
    if needs.is_empty() {
        return Some(Vec::new());
    }
    let flex = needs.iter().position(|n| n.flex).unwrap_or(needs.len() - 1);
    let mut heights: Vec<f32> = needs.iter().map(|n| n.content).collect();
    let others = |heights: &[f32]| -> f32 {
        heights
            .iter()
            .enumerate()
            .filter(|(i, _)| *i != flex)
            .map(|(_, h)| h)
            .sum()
    };
    // 2. Everything fits at its content height: nothing is capped.
    if heights.iter().sum::<f32>() <= r {
        heights[flex] = r - others(&heights);
        return Some(heights);
    }
    // 3. It overflows: each capped region is cut to its cap (prose keeps
    // its floor), the flexible region takes the rest.
    for (i, need) in needs.iter().enumerate() {
        if i == flex {
            continue;
        }
        if let Some(cap) = need.cap {
            let cap = if need.prose { cap.max(need.floor) } else { cap };
            heights[i] = need.content.min(cap);
        }
    }
    heights[flex] = r - others(&heights);
    // 4. Still under 160: the capped regions shrink in turn, last first,
    // towards their floor.
    for i in (0..needs.len()).rev() {
        if heights[flex] >= FLEX_MIN {
            break;
        }
        if i == flex || needs[i].cap.is_none() {
            continue;
        }
        let floor = needs[i].floor.min(needs[i].content);
        let give = (heights[i] - floor).max(0.).min(FLEX_MIN - heights[flex]);
        heights[i] -= give;
        heights[flex] += give;
    }
    // 5. Still not: stacked.
    (heights[flex] >= FLEX_MIN).then_some(heights)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The sidebar shown (260), and the titlebar (36) and status bar (24)
    /// above and under the page area (4.2): a window's page group.
    fn group(window: (f32, f32), zoom: f32) -> (f32, f32) {
        let (w, h) = (window.0 / zoom, window.1 / zoom);
        (w - 260., h - 36. - 24.)
    }

    fn project(p: f32, h: f32) -> Grid {
        decide(GridPage::Project, p, h, TextSize::Default)
    }

    #[test]
    fn the_common_windows_take_the_layout_of_the_table() {
        // 1440 x 900: P 1180, fitted in two (A 401, B 779; screens.md 8.37).
        let (p, h) = group((1440., 900.), 1.);
        assert_eq!((p, h), (1180., 840.));
        assert_eq!(
            project(p, h).layout,
            Layout::Fitted {
                columns: vec![401., 779.]
            }
        );
        // 1920 x 1080: P 1660, three (A 432, B and C 614).
        let (p, h) = group((1920., 1080.), 1.);
        assert_eq!(p, 1660.);
        assert_eq!(
            project(p, h).layout,
            Layout::Fitted {
                columns: vec![432., 614., 614.]
            }
        );
        // 2560: three, wider, A at its limit.
        let grid = project(2300., 1340.);
        assert_eq!(
            grid.layout,
            Layout::Fitted {
                columns: vec![480., 910., 910.]
            }
        );
    }

    /// The columns of `page` at `p` in a group of the default height.
    fn widths(page: GridPage, p: f32) -> Vec<f32> {
        match decide(page, p, 840., TextSize::Default).layout {
            Layout::Fitted { columns } => columns,
            Layout::Stacked { .. } => Vec::new(),
        }
    }

    #[test]
    fn a_topic_and_an_epic_take_the_columns_of_the_wireframes() {
        // screens.md 8.1 and 8.37: 755 and 425 at 1440, 614, 614 and 432 at
        // 1920; an epic as the project.
        assert_eq!(widths(GridPage::Topic, 1180.), vec![755., 425.]);
        assert_eq!(widths(GridPage::Topic, 1660.), vec![614., 614., 432.]);
        assert_eq!(widths(GridPage::Epic, 1180.), vec![401., 779.]);
        assert_eq!(widths(GridPage::Epic, 1660.), vec![432., 614., 614.]);
        for page in [GridPage::Topic, GridPage::Epic] {
            assert!(widths(page, 959.).is_empty(), "stacked under 960");
            for p in [960., 1001., 1399., 1400., 1777., 2300.] {
                assert_eq!(widths(page, p).iter().sum::<f32>(), p);
            }
        }
    }

    #[test]
    fn the_vault_pages_keep_two_columns_at_the_widths_of_their_table() {
        // components-vault.md 5: at 1440 (P 1180) A 708 and B 472; at 1920
        // (P 1660) A 1100 and B 560.
        assert_eq!(widths(GridPage::Vault, 1180.), vec![708., 472.]);
        assert_eq!(widths(GridPage::Vault, 1660.), vec![1100., 560.]);
        // An entry: the rest A, B clamp(40%, 400, 640).
        assert_eq!(widths(GridPage::VaultEntry, 1180.), vec![708., 472.]);
        assert_eq!(widths(GridPage::VaultEntry, 1660.), vec![1020., 640.]);
        assert!(widths(GridPage::Vault, 900.).is_empty());
    }

    #[test]
    fn the_inbox_takes_the_columns_of_the_wireframes() {
        assert_eq!(widths(GridPage::Inbox, 1180.), vec![560., 620.]);
        assert_eq!(widths(GridPage::Inbox, 1660.), vec![720., 940.]);
        assert_eq!(widths(GridPage::Inbox, 960.), vec![560., 400.]);
    }

    #[test]
    fn the_knowledge_base_keeps_its_list_beside_its_reader() {
        // screens.md 8.37: 649 and 531 at 1440; 940 and 720 at 1920.
        assert_eq!(widths(GridPage::Knowledge, 1180.), vec![649., 531.]);
        assert_eq!(widths(GridPage::Knowledge, 1660.), vec![940., 720.]);
        assert_eq!(widths(GridPage::Knowledge, 960.), vec![480., 480.]);
    }

    #[test]
    fn contacts_and_a_contact_take_the_columns_of_the_wireframes() {
        // screens.md 8.37: 401 and 779 at 1440; 398, 432 and 830 at 1920.
        assert_eq!(widths(GridPage::Contacts, 1180.), vec![401., 779.]);
        assert_eq!(widths(GridPage::Contacts, 1660.), vec![398., 432., 830.]);
        assert_eq!(widths(GridPage::Contact, 1180.), vec![472., 708.]);
        assert_eq!(widths(GridPage::Contact, 1660.), vec![465., 597., 598.]);
    }

    #[test]
    fn a_transcript_keeps_its_text_beside_its_properties() {
        assert_eq!(widths(GridPage::Transcript, 1180.), vec![779., 401.]);
        assert_eq!(widths(GridPage::Transcript, 1660.), vec![1180., 480.]);
    }

    #[test]
    fn a_document_puts_its_contents_first_in_three_columns() {
        assert_eq!(widths(GridPage::Document, 1180.), vec![802., 378.]);
        assert_eq!(widths(GridPage::Document, 1660.), vec![266., 996., 398.]);
        assert_eq!(widths(GridPage::Document, 2300.), vec![300., 1560., 440.]);
        // Without headings, two at any width.
        assert_eq!(two_columns(GridPage::Document, 1660.), vec![1220., 440.]);
    }

    #[test]
    fn docked_views_splits_and_short_groups_stack() {
        // 1920 with the terminal docked: P 1012, two.
        assert_eq!(project(1012., 1020.).columns(), 2);
        // 1440 with the terminal docked: P 532, stacked at the measure.
        assert_eq!(
            project(532., 840.).layout,
            Layout::Stacked {
                padding: 32.,
                column: 468.
            }
        );
        // Two groups side by side in 1920: 830 each, stacked.
        assert_eq!(project(830., 1020.).columns(), 0);
        // The terminal in the bottom panel of a 900-high window.
        assert_eq!(project(1180., 500.).columns(), 0);
        assert_eq!(project(1180., 599.).columns(), 0);
        assert_eq!(project(1180., 600.).columns(), 2);
        // The edges of the table.
        assert_eq!(project(959., 900.).columns(), 0);
        assert_eq!(project(960., 900.).columns(), 2);
        assert_eq!(project(1399., 900.).columns(), 2);
        assert_eq!(project(1400., 900.).columns(), 3);
        // A narrow group pads 16 a side.
        assert_eq!(
            project(440., 900.).layout,
            Layout::Stacked {
                padding: 16.,
                column: 408.
            }
        );
    }

    #[test]
    fn zoom_reads_the_effective_size() {
        // 150% at 1920 x 1080 lays out as 1280 x 720: two columns.
        let (p, h) = group((1920., 1080.), 1.5);
        assert_eq!((p, h), (1020., 660.));
        assert_eq!(project(p, h).columns(), 2);
        // 200% at 1920 x 1080: 960 x 540, stacked.
        let (p, h) = group((1920., 1080.), 2.);
        assert_eq!(project(p, h).columns(), 0);
    }

    #[test]
    fn columns_add_up_to_the_group_and_the_measure_follows_text_size() {
        for p in [960., 1001., 1180., 1399., 1400., 1661., 1999., 3000.] {
            let Layout::Fitted { columns } = project(p, 900.).layout else {
                panic!("{p} is fitted");
            };
            assert_eq!(columns.iter().sum::<f32>(), p, "{p}");
            assert!(columns.iter().all(|c| c.fract() == 0.), "{p}");
        }
        let widths: Vec<f32> = TextSize::ALL.iter().map(|s| measure(*s)).collect();
        assert_eq!(widths, [476., 510., 578.]);
        let widths: Vec<f32> = TextSize::ALL.iter().map(|s| document_measure(*s)).collect();
        assert_eq!(widths, [510., 544., 612.]);
        assert_eq!(ui_measure(), 476.);
        // Stacked, the column is the measure at most.
        let grid = decide(GridPage::Project, 900., 900., TextSize::Large);
        assert_eq!(
            grid.layout,
            Layout::Stacked {
                padding: 32.,
                column: 578.
            }
        );
    }

    fn need(content: f32, cap: Option<f32>) -> Need {
        Need {
            content,
            cap,
            floor: 120.,
            flex: false,
            prose: false,
        }
    }

    fn flex(content: f32) -> Need {
        Need {
            flex: true,
            ..need(content, None)
        }
    }

    #[test]
    fn when_everything_fits_nothing_is_capped() {
        // The mockup's finding: long questions over a short knowledge
        // region keep their whole height.
        let r = 800.;
        let heights = split_column(r, &[need(100., None), need(500., Some(320.)), flex(80.)]);
        assert_eq!(heights, Some(vec![100., 500., 200.]));
    }

    #[test]
    fn an_overflowing_column_caps_and_the_flexible_region_takes_the_rest() {
        let r = 800.;
        let heights = split_column(
            r,
            &[
                need(100., None),
                need(500., Some(320.)),
                need(90., Some(200.)),
                flex(2000.),
            ],
        );
        // Questions cut to their cap, a short region keeps its content.
        assert_eq!(heights, Some(vec![100., 320., 90., 290.]));
    }

    #[test]
    fn the_flexible_region_keeps_160_by_shrinking_capped_regions_last_first() {
        let r = 600.;
        let heights = split_column(
            r,
            &[
                need(150., None),
                need(400., Some(240.)),
                need(300., Some(180.)),
                flex(900.),
            ],
        )
        .unwrap();
        assert_eq!(heights.iter().sum::<f32>(), r);
        assert_eq!(heights[3], FLEX_MIN);
        // The last capped one gave first, down to its floor; then the one
        // above it.
        assert_eq!(heights[2], 120.);
        assert_eq!(heights[1], 170.);
    }

    #[test]
    fn a_column_that_cannot_keep_its_floors_is_stacked() {
        let r = 600.;
        assert_eq!(
            split_column(r, &[need(400., None), need(400., Some(240.)), flex(900.)]),
            None
        );
        // Prose keeps its 3 lines even under its cap.
        let prose = Need {
            prose: true,
            floor: 140.,
            ..need(400., Some(100.))
        };
        let heights = split_column(800., &[prose, flex(2000.)]).unwrap();
        assert_eq!(heights, vec![140., 660.]);
    }

    #[test]
    fn without_a_flexible_region_the_last_one_is() {
        let heights = split_column(500., &[need(100., None), need(50., None)]);
        assert_eq!(heights, Some(vec![100., 400.]));
        assert_eq!(split_column(500., &[]), Some(vec![]));
    }
}
