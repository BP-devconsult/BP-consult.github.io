// The microphone. While it is open, its sound comes in small pieces (onBlock) and its loudness can be read (level):
// the orb pulses with it. What is done with the pieces is not decided here: push-to-talk (voice/talk.js) sends them to
// the bridge only while the talk button is held.
// No SDK import here, so this file can be unit-tested with plain Node.

/** What the browser is asked for. */
export const MIC_ASK = { audio: { echoCancellation: true, noiseSuppression: true } };

const SAMPLES = 512;
/** After this long without an answer from the browser, the room says what may be going on. */
const WAIT_NOTICE_MS = 6000;

/**
 * How loud a block of sound is: 0 = silent, 1 = loud.
 * @param {Uint8Array} bytes  the wave as an analyser gives it: one byte per sample, 128 = rest
 */
export function levelOf(bytes) {
  const n = bytes.length;
  if (n === 0) return 0;
  let sum = 0;
  for (let i = 0; i < n; i++) { const d = (bytes[i] - 128) / 128; sum += d * d; }
  return Math.min(1, Math.sqrt(sum / n) * 6);
}

/**
 * Browsers keep an audio context asleep until the page was tapped or clicked, and may put it back to sleep.
 * Wakes `context` if it sleeps and hands it back.
 * @param {AudioContext} context  the page's audio context (the SDK makes it, and wakes it when a session starts)
 */
export function awake(context) {
  if (context.state === 'suspended') Promise.resolve(context.resume()).catch(() => {});
  return context;
}

/**
 * @param env
 *   getUserMedia(constraints) -> Promise<MediaStream>   the browser's microphone request
 *   audioContext() -> AudioContext                      the page's audio context, awake
 *   workletUrl                                          the address of capture-worklet.js, the recorder
 *   AudioWorkletNodeCtor                                the browser's AudioWorkletNode (a test hands in its own)
 *   inSession() -> boolean                              whether a VR or passthrough session runs
 *   later(ms, fn)                                       calls fn after ms milliseconds
 *   ui: { status(text), notice(title, body) }           the page's status line and the room's panel
 * @returns {{
 *   on: boolean,                 // the microphone is open
 *   rate(): number,              // samples a second of the pieces, 0 while closed
 *   muted: boolean,              // the microphone is open and one of its tracks is muted: it sends silence
   level(): number,             // 0 to 1, 0 while closed
 *   open(): Promise<boolean>,    // asks the browser if need be; resolves to whether the microphone is open now
 *   close(): void,
 *   onBlock: null | ((samples: Float32Array) => void),   // every piece of sound while the microphone is open
 *   onMute: null | (() => void),                          // a track of the microphone that is open now tells `mute`
 * }}
 */
export function createMic({ getUserMedia, audioContext, workletUrl, AudioWorkletNodeCtor = globalThis.AudioWorkletNode, inSession, later, ui }) {
  const buffer = new Uint8Array(SAMPLES);
  let open = null;     // what is wired while the microphone is open: { stream, context, source, analyser, recorder, silent }
  let asking = null;   // the request that is under way, so that a second open does not make a second one
  let loaded = null;   // the audio context whose recorder is loaded: a context loads it once
  let closes = 0;      // counts close() calls: an answer that comes after a close is for nobody

  function stopTracks(stream) { for (const track of stream.getTracks()) track.stop(); }

  /**
   * Ends a recorder for good. Taking it apart is not enough: the browser goes on calling a recorder on the audio
   * thread until the recorder itself gives up, and capture-worklet.js does that when it is told 'end'.
   */
  function endRecorder(recorder) {
    try { recorder.port.postMessage('end'); } catch { /* its port is gone, and so is the recorder */ }
  }

  function failed(e, about) {
    const why = (e && (e.message || e.name)) || String(e);
    ui.status('Mic failed: ' + why);
    ui.notice('Mic problem', about + why);
    return false;
  }

  async function switchOn() {
    const mine = closes;
    let context = null;
    try {
      context = audioContext();
      if (!context.audioWorklet || !AudioWorkletNodeCtor) throw new Error('This browser cannot record sound in a page.');
      if (loaded !== context) { await context.audioWorklet.addModule(workletUrl); loaded = context; }
    } catch (e) { return mine === closes ? failed(e, 'The microphone cannot be used: ') : false; }
    if (mine !== closes) return false; // closed while the recorder was loading: the browser is not even asked

    let stream = null;
    try { stream = await getUserMedia(MIC_ASK); }
    catch (e) { return mine === closes ? failed(e, 'The browser did not give microphone access: ') : false; }
    if (mine !== closes) { stopTracks(stream); return false; } // closed while the browser was asking

    let source = null, recorder = null, silent = null;
    try {
      source = context.createMediaStreamSource(stream);
      const analyser = context.createAnalyser();
      analyser.fftSize = SAMPLES;
      source.connect(analyser);
      recorder = new AudioWorkletNodeCtor(context, 'capture', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1, channelCountMode: 'explicit' });
      recorder.port.onmessage = (event) => { if (mic.onBlock) mic.onBlock(event.data); };
      source.connect(recorder);
      // A browser only runs a node whose sound ends up somewhere. The gain of 0 lets none of it out.
      silent = context.createGain();
      silent.gain.value = 0;
      recorder.connect(silent);
      silent.connect(context.destination);
      // A microphone can end under the page: unplugged, or taken away by the system. Without this the room would go
      // on believing that it hears, and send silence. (A track that the page stops itself tells nobody.)
      const gone = () => {
        if (!open || open.stream !== stream) return; // the room closed it first, or this is an older microphone
        mic.close();
        ui.notice('Mic problem', 'The microphone stopped by itself. The room asks for it again the next time you talk.');
      };
      // A microphone can also be muted: by the system, or by a button on a headset. It stays open and sends silence.
      const quiet = () => {
        if (!open || open.stream !== stream) return;
        if (mic.onMute) mic.onMute();
      };
      for (const track of stream.getTracks()) { track.addEventListener('ended', gone); track.addEventListener('mute', quiet); }
      open = { stream, context, source, analyser, recorder, silent };
    } catch (e) {
      stopTracks(stream); // never leave the microphone open behind a failure
      if (recorder) endRecorder(recorder);
      for (const node of [source, recorder, silent]) { try { if (node) node.disconnect(); } catch { /* it was not wired yet */ } }
      return failed(e, 'The microphone cannot be used: ');
    }
    ui.status('Mic on');
    return true;
  }

  const mic = {
    onBlock: null,
    onMute: null,

    get on() { return open !== null; },

    get muted() { return open !== null && open.stream.getTracks().some((track) => track.muted === true); },

    rate() { return open ? open.context.sampleRate : 0; },

    level() {
      if (!open) return 0;
      open.analyser.getByteTimeDomainData(buffer);
      return levelOf(buffer);
    },

    open() {
      if (open) return Promise.resolve(true);
      if (asking) return asking;
      const request = switchOn().finally(() => { if (asking === request) asking = null; });
      asking = request;
      // In VR the browser's question about the microphone may be out of sight. Without a word the press would
      // seem to do nothing.
      later(WAIT_NOTICE_MS, () => {
        if (asking === request && inSession()) {
          ui.notice('Mic waiting', 'The browser has not answered yet. If no question about the microphone shows here, leave VR and answer it on the page.');
        }
      });
      return request;
    },

    close() {
      closes++;
      asking = null; // a request that is under way gives its microphone back when the answer comes
      if (!open) return;
      const { stream, source, recorder, silent } = open;
      open = null;
      recorder.port.onmessage = null;
      endRecorder(recorder);
      stopTracks(stream);
      for (const node of [source, recorder, silent]) { try { node.disconnect(); } catch { /* already apart */ } }
      ui.status('Mic off');
    },
  };
  return mic;
}
