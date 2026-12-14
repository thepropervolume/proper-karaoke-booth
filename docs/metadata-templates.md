# Filename and Folder Templates

Open **Preferences → Library & Sources**. Put the most specific pattern first. The first matching pattern wins. When repeating a built-in field such as `${Artist}` in the filename and a folder, both values must agree after trimming and ignoring case.

These patterns are accepted. Put specific patterns before a catch-all:

```text
${DJ Code}-${Track Number} - ${Artist} - ${Title}
${Artist}/${Artist} - ${Title}
${Artist}/${Track Number} - ${Artist} - ${Title}
${Artist}/${Track Number}.${Title}
${Track Number}.${Artist} - ${Title}
${Artist}/${Title}
```

`${Track Name}` is an alias for `${Title}`. The first example also matches `PVOL-0123 - Jank Wagoons - Soggy Fries.mp4` and extracts DJ Code `PVOL`, Track Number `0123`, artist **Jank Wagoons**, and title **Soggy Fries**. Use `${Brand}`, `${Key}`, `${BPM}`, `${Duration}`, `${Source}`, `${Date Added}` or `${Filename}` to capture additional fields. Source and Filename in the library still identify the real provider and file basename. Dates accept ISO dates and durations accept seconds or minutes and seconds. The [brand catalog](karaoke-brands.md) maps recognized prefixes to names.

Custom placeholders such as `${Album}`, `${Year}` and `${Mix Type}` save their extracted values. The column picker lists discovered fields and lets you show and sort them. Repeated custom names keep the first value. Put a literal separator between variables and use `/` between directories.

New imports use the saved templates. After editing the filename templates or fallback format, use **Save metadata patterns** in Preferences. That saves the filename rules and keeps Preferences open. Then choose **Preview filename metadata changes**. Review the proposed field values and select the songs to update. Only confirmed proposals write to the show database. Recognized differences between viable interpretations are marked. Patterns are limited to 32 entries, 512 characters each and 64 distinct captured fields per track.

The metadata tests cover the exact filename example, repeated fields, custom values, conflicting repeats, ambiguous splits, stale review and path limits.
