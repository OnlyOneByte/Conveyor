`sameLine` fails unless its two targets share a line: their boxes must overlap vertically by at least half the shorter box's height. `jobs-failed-note` uses it at 390 to keep a failed job's status on its name's line rather than beside the reason under it, and `jobs-failed` uses it at both widths to keep the status glyph on the name's line rather than centred on the whole text block.

It reads both boxes in the same frame, so a page that is still moving, such as one fading in, measures as it stands.
