# Demo film

76 seconds, 1920×1080, narration in an AI clone of my own voice (ElevenLabs), English captions. Served from the demo site
at [ikrar.sasateguh.com/video/ikrar.mp4](https://ikrar.sasateguh.com/video/ikrar.mp4); the MP4 is not in git.

- [`skrip.json`](skrip.json): the ten narration lines, as captioned (`sari`) and as spoken (`baca`).
- [`tangkap.mjs`](tangkap.mjs): the captures. It opens the live site and presses three "Try to cheat it" buttons;
  [`assets/shots/log.json`](assets/shots/log.json) holds what each press returned.
- [`index.tmpl`](index.tmpl) + [`filem.json`](filem.json): the film, one page where every frame is a function of time.
- [`rakam.mjs`](rakam.mjs): renders that page frame by frame in Chromium (15 fps) and mixes the narration; the
  host's engine then normalises loudness and measures the file (`JANA.json`: 76.0 s, −16.7 LUFS, −1.9 dBTP).
- [`transkrip.txt`](transkrip.txt): a speech-to-text pass over the final file (faster-whisper small), to check the
  narration says what the script says.
