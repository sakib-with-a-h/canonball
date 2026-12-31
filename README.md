# CANONBALL · Marvel Multiverse Timeline

**Live site:** https://sakib-with-a-h.github.io/canonball/

A fan-made map of the Marvel multiverse, styled like an old CRT TV. Flip through channels to visit
each universe, follow its branches and Nexus events, see time-travel jumps, and check release dates.
There's also a **What If…?** simulator where you can change the past and watch new branches form.

## Please note

- **This is a fan project.** It isn't affiliated with or endorsed by Marvel, Disney, Sony or any
  studio. All names and titles belong to their owners. The site uses no official posters, logos or clips.
- **It was built with AI.** Mistakes are possible: wrong dates, missing events, or odd timeline calls.

## Spot a mistake or want something added?

- **Open an issue** on this repo and tell me what to fix or add, or
- **Fix it yourself:** all the data lives in one file, `data/multiverse.json`. Edit it and send a pull request.

## Run it on your computer

You only need Python 3:

```sh
python server.py
```

Then open http://127.0.0.1:8765. The built-in editor at `/editor/` lets you change the data without
touching the JSON by hand.

## License

Code: [MIT](LICENSE) · Written data: [CC BY 4.0](data/LICENSE.md)
