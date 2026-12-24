// The line to the live server: who this player is, who else is here, and the game
// being flown. Nothing here draws, and nothing waits on it, so the game runs the
// same whether or not anybody answers.
//
// `status` is one of:
//   connecting    the first try
//   live          connected, and told about everything as it happens
//   reconnecting  the connection dropped a moment ago
//   offline       no server, or none that answers
//   demo          connected to a server full of pretend players

const VERSION = 1;
const BEAT = 15_000;
const LATE = 8_000; // no answer to a beat in this long, and the line is dead
const GIVE_UP = 12_000; // after this long without a line, say so
const WAITS = [300, 1000, 2000, 5000, 10_000, 20_000, 30_000];
const HIDDEN = 30_000; // a tab in the background hangs up after this long
const ASLEEP = 10 * 60_000; // and so does one that nobody touches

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
  let wanted = ""; // the name to ask for as soon as there is somebody to ask
  let ticket = null; // the seed for the next game, from the server
  let trip = null; // the game the server is following
  let answer = null; // what to do when it answers about a name
  let touched = performance.now();
  let doing = "title";

  const emit = (type, value) => hears[type]?.(value);
  const say = (message) => line?.readyState === 1 && line.send(JSON.stringify(message));

  function look() {
    let next = "offline";
    if (line && !stale) next = demo ? "demo" : "live";
    else if (address && !resting && performance.now() - lostAt < GIVE_UP) next = tries || me || stale ? "reconnecting" : "connecting";
    if (next === status) return;
    status = next;
    emit("status", status);
  }

  // --- The line -------------------------------------------------------------

  function open() {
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
      const token = store.get("token") ?? undefined;
      socket.send(JSON.stringify({ t: "hello", v: VERSION, token, game: trip?.game ?? ticket?.id }));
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
    socket.onclose = () => {
      clearTimeout(slow);
      if (socket === trying) {
        trying = null;
        if (!line) again();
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
    retry = setTimeout(open, wait * (0.7 + Math.random() * 0.6)); // so that not everybody comes back at once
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
    open();
  }

  // --- What the server says -------------------------------------------------

  const heard = {
    welcome(message) {
      demo = message.demo;
      stale = message.stale;
      if (!message.me && store.get("token")) store.remove("token"); // it has forgotten us
      know(message.me);
      if (trip && message.game.id !== trip.game) {
        const { run } = trip;
        trip = null;
        emit("void", { run });
      }
      if (!trip) deal(message.game);
      look();
      emit("board", message.board);
      emit("live", message.live);
      if (me && (!wanted || wanted === me.name)) resend();
      else if (wanted) say({ t: "join", name: wanted });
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
    turn: () => open(), // the server is about to hang up, so open another line first
    joined(message) {
      if (message.token) store.set("token", message.token);
      know(message.me);
      resend();
      settle({ me });
    },
    refused(message) {
      wanted = "";
      if (!settle(message)) emit("refused", message);
    },
    again: () => trip && ((trip.told = 0), tell()),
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
    forgotten(message) {
      trip = null;
      know(null);
      deal(message.next);
      emit("forgotten");
    },
  };

  function know(player) {
    me = player;
    if (me) wanted = me.name;
    emit("me", me);
  }

  function deal({ id, seed }) {
    if (ticket?.id === id) return;
    ticket = { id, seed };
    emit("ticket", ticket);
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
    if (!me || line?.readyState !== 1) return;
    say({ t: "fly", game, from: told, releases: run.releases.slice(told), step });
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
    for (const end = performance.now() + ms; !line && address && performance.now() < end; ) await pause(40);
    return Boolean(line);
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
      trip = { game: ticket.id, run, step, told: 0 };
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

    // Whether the server is still following this run.
    follows: (run) => trip?.run === run,

    touch: wake,
    forget() {
      wanted = "";
      store.remove("token");
      say({ t: "forget" });
    },
    // What the player is looking at: "title", "play" or "over".
    set doing(value) {
      doing = value;
    },
  };

  if (address) {
    open();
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
      open();
    });
    // Another tab has just been given a name, so this one is the same player.
    addEventListener("storage", ({ key, newValue }) => key === "orrery.token" && newValue && !me && open());
    // Coming back to a page the browser had put away.
    addEventListener("pageshow", ({ persisted }) => persisted && !line && open());
  }
  return live;
}
