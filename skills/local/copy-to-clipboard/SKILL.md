---
name: copy-to-clipboard
description: Copy the requested content to the clipboard.
disable-model-invocation: true
---

# Copy to clipboard

Put the content the user specifies into the clipboard as-is.

## Steps

1. Decide what to copy. If the target is unclear, use the previous answer or the output the user points to. If it is still ambiguous, ask.
2. Pass the content unmodified to the clipboard command via a heredoc. Quote the delimiter so quotes and `$` are not expanded.

   ```sh
   pbcopy <<'CLIPBOARD_EOF'
   <content>
   CLIPBOARD_EOF
   ```

   - macOS: `pbcopy`
   - Linux: `wl-copy` or `xclip -selection clipboard`
   - Windows/WSL: `clip.exe`
3. For file contents, use `pbcopy < <file>`.
4. Confirm in one line that it was copied. Do not print the copied content again.
