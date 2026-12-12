# Embeddable widget

```html
<script src="https://YOUR-DOMAIN/api/widget.js" data-key="pk_..." defer></script>
```
The dashboard (Assistant > Settings & embed) shows this snippet with your real key.

Options: `data-title`, `data-color="#16a34a"`, `data-position="left"`, `data-lang="bn"`, `data-welcome="..."`.

- Built as one dependency-free file. It lives in a Shadow DOM, so the host page's CSS cannot break it and it cannot break the page.
- The key is public (it is visible in page source). Protection is: the page's `Origin` must be in the assistant's **allowed origins**, per-visitor and per-assistant rate limits, and the workspace's monthly quota.
- Without a matching origin the widget shows a clear message instead of failing silently.
- Answers stream in word by word and list their sources. Text is inserted as text, never as HTML.
- Limitation: `Origin` can be forged by a non-browser client, so the key is not an authentication secret. That is why rate limits and quotas exist.
- Try it locally: `demo/widget-demo.html` (served by the dashboard dev server) after `seed-demo`.
