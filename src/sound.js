// Small glass chimes, made on the spot. Silent until the player asks for sound.

const NOTES = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21];

export function createSound() {
  let audio;
  let out;
  let on = false;

  function start() {
    audio = new AudioContext();
    out = audio.createGain();
    out.gain.value = 0.5;
    const echo = audio.createDelay(1);
    const fade = audio.createGain();
    echo.delayTime.value = 0.31;
    fade.gain.value = 0.28;
    out.connect(audio.destination);
    out.connect(echo).connect(fade).connect(echo);
    fade.connect(audio.destination);
  }

  function ring(freq, volume, length) {
    const now = audio.currentTime;
    for (const [partial, share, life] of [[1, 1, 1], [2.76, 0.32, 0.5], [5.4, 0.12, 0.25]]) {
      const tone = audio.createOscillator();
      const gain = audio.createGain();
      tone.frequency.value = freq * partial;
      gain.gain.setValueAtTime(0, now);
      gain.gain.linearRampToValueAtTime(volume * share, now + 0.006);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + length * life);
      tone.connect(gain).connect(out);
      tone.start(now);
      tone.stop(now + length * life + 0.05);
    }
  }

  const note = (n) => 293.66 * 2 ** (n / 12);

  return {
    get on() {
      return on;
    },
    set(value) {
      on = value;
      if (!on) return void audio?.suspend();
      if (!audio) start();
      audio.resume();
    },
    caught(count, graze) {
      if (!on) return;
      ring(note(NOTES[count % NOTES.length]), 0.2, 1.8);
      if (graze) setTimeout(() => on && ring(note(NOTES[(count + 2) % NOTES.length] + 12), 0.12, 1.4), 90);
    },
    letGo() {
      if (on) ring(note(-12), 0.05, 0.35);
    },
    // One soft note as each planet reaches its place in the figure.
    landed(count) {
      if (on) ring(note(NOTES[count % NOTES.length] - 12), 0.07, 1.6);
    },
    lost() {
      if (!on) return;
      [7, 4, 0].forEach((n, i) => setTimeout(() => on && ring(note(n - 12), 0.13, 2.2), i * 170));
    },
  };
}
