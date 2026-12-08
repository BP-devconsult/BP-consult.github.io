// The mic test: the orb pulses with your voice. Nothing is recorded and nothing leaves the headset.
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
 *   inSession() -> boolean                              whether a VR or passthrough session runs
 *   later(ms, fn)                                       calls fn after ms milliseconds
 *   ui: { status(text), notice(title, body) }           the page's status line and the room's panel
 * @returns {{ on: boolean, level(): number, toggle(): Promise<boolean> }}
 *   level: 0 to 1, 0 while the test is off; toggle: switches the test, resolves to whether it is on now
 */
export function createMic({ getUserMedia, audioContext, inSession, later, ui }) {
  const buffer = new Uint8Array(SAMPLES);
  let stream = null;
  let source = null;
  let analyser = null;
  let asking = null; // the request that is under way, so that a second press does not make a second one

  function stopTracks(s) { for (const track of s.getTracks()) track.stop(); }

  function switchOff() {
    stopTracks(stream);
    source.disconnect();
    stream = source = analyser = null;
    ui.status('Mic off');
    if (inSession()) ui.notice('Mic off', 'Press A or X to test it again.');
    return false;
  }

  async function switchOn() {
    let got = null;
    try {
      got = await getUserMedia(MIC_ASK);
      const context = audioContext();
      const node = context.createMediaStreamSource(got);
      const meter = context.createAnalyser();
      meter.fftSize = SAMPLES;
      node.connect(meter);
      stream = got; source = node; analyser = meter;
    } catch (e) {
      if (got) stopTracks(got); // never leave the microphone open behind a failure
      const why = (e && (e.message || e.name)) || String(e);
      ui.status('Mic failed: ' + why);
      ui.notice('Mic problem', 'The browser did not give microphone access: ' + why);
      return false;
    }
    ui.status('Mic on: talk and watch the orb');
    if (inSession()) ui.notice('Mic on', 'Talk and watch the orb pulse. Press A or X again to stop.');
    return true;
  }

  return {
    get on() { return stream !== null; },

    level() {
      if (!analyser) return 0;
      analyser.getByteTimeDomainData(buffer);
      return levelOf(buffer);
    },

    toggle() {
      if (asking) return asking;
      if (stream) return Promise.resolve(switchOff());
      const request = switchOn().finally(() => { asking = null; });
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
  };
}
