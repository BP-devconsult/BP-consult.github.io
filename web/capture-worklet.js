// The recorder. It runs on the browser's audio thread (an audio worklet), where the microphone's sound arrives in
// small blocks, and hands the page pieces of 2048 samples: 43 thousandths of a second at the usual 48000 samples a
// second. The page (src/mic.js) decides what happens with them; nothing is kept here.
// When the page closes the microphone it sends the word 'end'. From then on the recorder answers false, which lets
// the browser drop it: a recorder that goes on answering true is called for as long as the page lives.
// This file is served as it is, not built: the browser loads it by its address.
const PIECE = 2048;

class Capture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.piece = new Float32Array(PIECE);
    this.filled = 0;
    this.ended = false;
    this.port.onmessage = (event) => { if (event.data === 'end') this.ended = true; };
  }

  process(inputs) {
    if (this.ended) return false;
    const channel = inputs[0] && inputs[0][0]; // the first channel of the first input; none while nothing is connected
    if (!channel) return true;
    let from = 0;
    while (from < channel.length) {
      const take = Math.min(PIECE - this.filled, channel.length - from);
      this.piece.set(channel.subarray(from, from + take), this.filled);
      this.filled += take;
      from += take;
      if (this.filled === PIECE) {
        this.port.postMessage(this.piece.slice()); // a copy: this.piece is filled again at once
        this.filled = 0;
      }
    }
    return true; // stay alive until the page says the end
  }
}

registerProcessor('capture', Capture);
