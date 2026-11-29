---
name: copy-to-clipboard
description: Copy the requested content to the clipboard.
disable-model-invocation: true
---

# Copy to clipboard

Copy the target to the clipboard **verbatim**: byte for byte what the user would see, with no summary, reformatting, or added framing.

1. **Pick the target.** Use what the user names; with nothing named, use your previous answer. Done when exactly one piece of content is selected. If two candidates fit equally, ask.
2. **Copy it.**
   - File: `pbcopy < <file>`
   - Text: a heredoc with a quoted delimiter, so `$`, backticks, and quotes pass through untouched. Pick a delimiter that does not appear as a line in the content. The `printf '%s' "$(…)"` wrapper drops the trailing newline the heredoc adds, so the clipboard ends where the content ends.

     ```sh
     printf '%s' "$(cat <<'CLIPBOARD_EOF'
     <content>
     CLIPBOARD_EOF
     )" | pbcopy
     ```

   Off macOS, use the platform's clipboard command in place of `pbcopy`.
3. **Confirm** with one line naming what was copied (e.g. "Copied the previous answer, 42 lines.").
