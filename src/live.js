// The line to the live server: who this player is, who else is here, and the game
// being flown. Nothing here draws, and nothing waits on it, so the game runs the
// same whether or not anybody answers.
//
// `status` is one of:
//   connecting    the first try
//   live          connected, and told about everything as it happens
//   reconnecting  the connection dropped a moment ago
//   paused        hung up, because nobody is looking; any touch goes on
//   offline       no server, or none that answers
//   demo          connected to a server full of pretend players

const VERSION = 3; // as in server/live.js
const BEAT = 15_000;
const LATE = 8_000; // no answer to a beat in this long, and the line is dead
const GIVE_UP = 12_000; // after this long without a line, say so
const WAITS = [300, 1000, 2000, 5000, 10_000, 20_000, 30_000];
const HIDDEN = 30_000; // a tab in the background hangs up after this long
const ASLEEP = 10 * 60_000; // and so does one that nobody touches
const FORGOTTEN = 4001; // why the server hung up
const OTHER = 4002; // it has other rules by now

const pause = (ms) => new Promise((done) => setTimeout(done, ms));

export function createLive({ address, store }) {
  const hears = {};
  let status = address ? "connecting" : "offline";
  let line = null; // the socket in use
  let trying = null; // the one being opened
  let tries = 0;
  let lostAt = performance.now();
  let retry;
  let late;
  let stale = false;
  let demo = false;
  let resting = false; // hung up on purpose, because nobody is looking
  let me = null;
  let secret = null; // kept here as well, because storage can be switched off
  let leaving = Boolean(store.get("forget")); // asked to be forgotten, and not yet heard that it is done
  let wanted = ""; // the name to ask for as soon as there is somebody to ask
  let ticket = null; // the seed for the next game, from the server
  let trip = null; // the game the server is following
  let answer = null; // what to do when it answers about a name
  let touched = performance.now();
  let doing = "title";

  const emit = (type, value) => hears[type]?.(value);
  const open = () => line?.readyState === 1;
  const say = (message) => open() && line.send(JSON.stringify(message));
  const token = () => store.get("token") ?? secret ?? undefined;

  function look() {
    let next = "offline";
    if (line && !stale) next = demo ? "demo" : "live";
    else if (resting) next = "paused";
    else if (address && performance.now() - lostAt < GIVE_UP) next = tries || me || stale ? "reconnecting" : "connecting";
    if (next === status) return;
    status = next;
    emit("status", status);
  }

  // --- The line -------------------------------------------------------------

  function connect() {
    clearTimeout(retry);
    if (!address || trying || resting) return;
    let socket;
    try {
      const url = new URL(address, document.baseURI);
      url.protocol = url.protocol.replace("http", "ws");
      socket = trying = new WebSocket(url);
    } catch {
      return again();
    }
    const slow = setTimeout(() => socket.close(), 10_000);
    socket.onopen = () => {
      socket.send(JSON.stringify({ t: "hello", v: VERSION, token: token(), game: trip?.game ?? ticket?.id }));
    };
    socket.onmessage = ({ data }) => {
      const message = JSON.parse(data);
      clearTimeout(late);
      late = null;
      if (message.t === "welcome") {
        clearTimeout(slow);
        take(socket);
      }
      if (socket === line) heard[message.t]?.(message);
    };
    socket.onclose = ({ code }) => {
      clearTimeout(slow);
      if (code === OTHER) emit("old");
      if (code === FORGOTTEN && socket === line) forgotten();
      if (socket === trying) {
        trying = null;
        if (!line || leaving) again();
      } else if (socket === line) lost();
    };
  }

  // The new line is up, so the old one can go.
  function take(socket) {
    const old = line;
    line = socket;
    trying = null;
    tries = 0;
    old?.close();
  }

  function lost() {
    if (!line) return;
    const old = line;
    line = null;
    old.close();
    clearTimeout(late);
    late = null;
    lostAt = performance.now();
    settle({ offline: true });
    again();
  }

  function again() {
    look();
    if (resting) return;
    clearTimeout(retry);
    const wait = WAITS[Math.min(tries++, WAITS.length - 1)];
    retry = setTimeout(connect, wait * (0.7 + Math.random() * 0.6)); // so that not everybody comes back at once
    setTimeout(look, GIVE_UP + 50);
  }

  function hangUp() {
    if (resting || !address) return;
    resting = true;
    clearTimeout(retry);
    trying?.close();
    if (line) lost();
    look();
  }

  function wake() {
    touched = performance.now();
    if (!resting) return;
    resting = false;
    tries = 0;
    lostAt = performance.now();
    look();
    connect();
  }

  // --- What the server says -------------------------------------------------

  const heard = {
    welcome(message) {
      demo = message.demo;
      stale = message.stale;
      // The name asked for while there was no line, or the old one if the server has
      // lost us.
      const name = wanted || (message.me ? "" : (me?.name ?? ""));
      if (leaving && !message.me) nobody();
      know(leaving ? null : message.me);
      if (trip && message.game.id !== trip.game) {
        const { run } = trip;
        trip = null;
        // It may have ended just as the line did, and count all the same.
        if (message.over) emit("over", { run, score: message.over.score, me });
        else emit("void", { run });
      }
      if (!trip) deal(message.game);
      look();
      emit("board", message.board);
      emit("live", message.live);
      if (leaving) return say({ t: "forget" });
      if (me) resend();
      if (name && name !== me?.name) ask(name);
    },
    live: (message) => emit("live", message),
    board: (message) => emit("board", message.players),
    rank: ({ rank, score }) => emit("rank", { rank, score }),
    stale(message) {
      stale = message.stale;
      lostAt = performance.now();
      if (stale) setTimeout(look, GIVE_UP + 50);
      look();
    },
    turn: () => connect(), // the server is about to hang up, so open another line first
    joined(message) {
      if (message.token) store.set("token", (secret = message.token));
      wanted = "";
      know(message.me);
      resend();
      settle({ me });
    },
    refused(message) {
      wanted = "";
      if (!settle(message)) emit("refused", message);
    },
    again: () => trip && ((trip.told = 0), tell()),
    // The server heard late that the trip had begun, and checks it no faster than it
    // can have been flown.
    wait({ game, ms }) {
      if (trip?.game !== game) return;
      trip.told = 0;
      trip.held = performance.now() + ms;
      setTimeout(() => trip?.game === game && tell(), ms + 50);
    },
    over(message) {
      const run = trip?.game === message.game ? trip.run : null;
      if (run) trip = null;
      know(message.me);
      deal(message.next);
      if (run) emit("over", { run, score: message.score, me });
    },
    void(message) {
      const run = trip?.game === message.game ? trip.run : null;
      if (run) trip = null;
      deal(message.next);
      if (run) emit("void", { run, reason: message.reason });
    },
    pin(message) {
      if (message.me) know(message.me);
      replied?.(message);
    },
    signin(message) {
      if (message.token) {
        store.set("token", (secret = message.token));
        wanted = "";
        know(message.me);
      }
      replied?.(message);
    },
    forgotten(message) {
      const name = wanted; // a new one, if they are already playing again
      nobody();
      deal(message.next);
      if (name) ask(name);
    },
  };

  function know(player) {
    me = player;
    emit("me", me);
  }

  function ask(name) {
    wanted = name;
    say({ t: "join", name });
  }

  // The server knows nothing about this browser any more.
  function nobody() {
    const run = trip?.run;
    leaving = false;
    secret = trip = null;
    wanted = "";
    store.remove("token");
    store.remove("forget");
    know(null);
    if (run) emit("void", { run });
  }

  // They asked for that in another tab, or their name was taken away. This one may
  // not have heard yet who they were.
  function forgotten(elsewhere = false) {
    if (!elsewhere && !me && !token()) return;
    nobody();
    emit("forgotten");
  }

  function deal({ id, seed }) {
    if (ticket?.id === id) return;
    ticket = { id, seed };
    emit("ticket", ticket);
  }

  // Says something and waits for the answer to it. Answers { problem } if that won't do.
  let replied = null;
  async function request(message) {
    if (!open() || leaving) return { problem: "You are not connected now. Try again in a moment." };
    const reply = new Promise((done) => (replied = done));
    say(message);
    const result = await Promise.race([reply, pause(8000).then(() => ({ problem: "The game didn't answer. Try again in a moment." }))]);
    replied = null;
    return result;
  }

  function settle(result) {
    const done = answer;
    answer = null;
    done?.(result);
    return Boolean(done);
  }

  // --- The game -------------------------------------------------------------

  // Tells the server what it doesn't know yet about the trip.
  function tell() {
    const { game, run, step, told } = trip;
    if (!me || !open() || performance.now() < trip.held) return;
    say({ t: "fly", game, from: told, releases: run.releases.slice(told), step, lives: run.lives });
    trip.told = run.releases.length;
  }

  // After a new line or a new name, from the beginning.
  function resend() {
    if (!trip) return;
    const { wide, start } = trip.run;
    say({ t: "start", game: trip.game, wide, start });
    trip.told = 0;
    if (trip.step > Math.max(0, start)) tell();
  }

  const connected = async (ms) => {
    const ready = () => Boolean(line) && !leaving;
    for (const end = performance.now() + ms; !ready() && address && performance.now() < end; ) await pause(40);
    return ready();
  };

  const live = {
    on: (type, hear) => void (hears[type] = hear),
    get status() {
      return status;
    },
    get me() {
      return me;
    },
    get ticket() {
      return ticket;
    },

    // Asks to be called `name`. Answers { me }, { problem } or { offline }.
    async join(name) {
      wake();
      if (me?.name === name) return { me };
      wanted = "";
      if (!(await connected(status === "offline" ? 0 : 2500))) {
        wanted = name;
        return { offline: true };
      }
      if (me?.name === name) return { me };
      const reply = new Promise((done) => (answer = done));
      say({ t: "join", name });
      const result = await Promise.race([reply, pause(5000).then(() => ({ offline: true }))]);
      if (result.offline) wanted = name;
      answer = null;
      return result;
    },

    // Waits a moment for the next seed, if one is on its way.
    async ready(ms = 700) {
      for (const end = performance.now() + ms; line && !ticket && performance.now() < end; ) await pause(30);
    },

    // The game with this run has begun. Only a game with the server's seed counts.
    begin(run, step) {
      if (!ticket || ticket.seed !== run.seed) return false;
      trip = { game: ticket.id, run, step, told: 0, held: 0 };
      ticket = null;
      say({ t: "start", game: trip.game, wide: run.wide, start: run.start });
      return true;
    },

    // The player let go, or something came of it, `step` steps in.
    progress(run, step) {
      if (trip?.run !== run) return;
      trip.step = step;
      tell();
    },

    // The comet is lost, and the player won't carry on.
    done(run) {
      if (trip?.run === run) say({ t: "done", game: trip.game });
    },

    // Whether the server is still following this run.
    follows: (run) => trip?.run === run,

    touch: wake,
    // Sets the PIN for other devices. Answers { me } or { problem }.
    setPin: (pin) => request({ t: "pin", pin }),
    // Goes on as somebody who already plays. Answers { me } or { problem }.
    signIn: (name, pin) => request({ t: "signin", name, pin }),
    // Returns false if that has to wait until there is a line again.
    signOut() {
      if (!open() || !me?.pin) return false;
      wanted = "";
      say({ t: "signout" });
      return true;
    },
    // Asks the server to forget this player. Returns false if that has to wait until
    // there is a line again.
    forget() {
      wanted = "";
      if (!me && !token()) return true;
      const asked = leaving;
      leaving = true;
      store.set("forget", "1");
      if (me) say({ t: "forget" });
      else if (open() && !asked) connect(); // it didn't know this secret, so ask once more
      know(null);
      return open();
    },
    // What the player is looking at: "title", "play" or "over".
    set doing(value) {
      doing = value;
    },
  };

  if (address) {
    connect();
    setInterval(() => {
      const still = performance.now() - touched;
      if (still > ASLEEP) return hangUp();
      if (!line) return;
      say({ t: "beat", doing, still: Math.round(still) });
      late ??= setTimeout(lost, LATE);
    }, BEAT);

    let hidden;
    document.addEventListener("visibilitychange", () => {
      clearTimeout(hidden);
      if (document.hidden) hidden = setTimeout(hangUp, HIDDEN);
      else wake();
    });
    addEventListener("offline", lost);
    addEventListener("online", () => {
      tries = 0;
      connect();
    });
    // Another tab has just been given a name, so this one is the same player. Or it
    // has been forgotten, and then so has this one.
    addEventListener("storage", ({ key, newValue }) => {
      if (key !== "orrery.token") return;
      if (!newValue) forgotten(true);
      else if (!me) connect();
    });
    // Coming back to a page the browser had put away.
    addEventListener("pageshow", ({ persisted }) => persisted && !line && connect());
  }
  return live;
}
