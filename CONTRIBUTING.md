# Contributing to Canonball

Thanks for helping. Most contributions are data, and you don't need to write any code for those.

## Fix or add data (no coding)

1. Fork the repo and run it locally with `python server.py`, then open `http://127.0.0.1:8765/editor/`.
   (Or use the Studio on the hosted site: there, **Save** downloads `multiverse.json`.)
2. Right-click in the tree or on the timeline strip to add a universe, movie, series, character,
   event or branch. Select anything to edit it.
3. Keep the **Checks** panel free of errors. Warnings are worth a look too.
4. Commit `data/multiverse.json` and open a pull request. Say where your dates come from: an on-screen
   date, dialogue, or an official timeline book.

CI runs `node tools/validate.mjs` on every pull request. You can run it yourself with Node 18 or newer.

### Data rules

- **Write in your own words.** No copied synopses, wiki text or long quotes.
- **On-screen first.** Use dates shown or stated on screen. If sources disagree, pick the best-supported
  year, tick *approximate year*, and add the disagreement as a plot hole.
- **Plot holes** should be specific and checkable ("X happens in 2016 but Y says 2015"), not opinions.
- **No leaks or rumours.** An upcoming title can go in once the studio has officially dated it. Leave
  its cast and plot empty (or say they're unconfirmed) until they're official.
- **Story order:** the Explorer sorts by the first year in *Set in*. When that's misleading (a prologue
  in 1943, a story in 2011), fill in *Story-order position*; decimals break ties (2018.5 comes after 2018).
- **Groups and phases:** every universe needs an *Explorer group* (its filter chip). MCU titles get
  their official *Phase* and *Saga*.
- **Images:** see `images/README.md`. Never official posters, logos, stills, screenshots or promo art.
  The site generates its own covers and portraits, so images are always optional.

## Change the code

- No build step and no dependencies: plain HTML, CSS and JavaScript (classic scripts on `window.CB`).
- The Explorer is `explorer.js`; the What-If simulator is `app.js`; both draw their art with `art.js`.
- `engine.js` holds the time-travel rules. If you change them, test the five built-in scenarios
  (What-If page → TVA tab → Try a scenario) and check that the Studio's checks still pass.
- Test at phone width (375 px) and laptop width (1280 px or more).
- Keep pull requests focused, one change per pull request.

## Discussions and conduct

Questions and theories belong in Discussions, or in the site's 💬 Discuss panel. Bugs and data
corrections belong in Issues. Everyone follows the [Code of Conduct](CODE_OF_CONDUCT.md).
