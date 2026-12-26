// Microphone capture off the screen thread: joins samples in ~40 ms blocks and sends to page.
// Runs inside AudioWorklet (own global scope), so imports nothing.
class CapturaDeVoz extends AudioWorkletProcessor {
  constructor() {
    super();
    // 40 ms at context rate (16 kHz: 640 samples).
    this.tamanho = Math.round(sampleRate * 0.04);
    this.bloco = new Float32Array(this.tamanho);
    this.usado = 0;
  }
  process(entradas) {
    const canal = entradas[0]?.[0];
    if (!canal) return true;
    let i = 0;
    while (i < canal.length) {
      const n = Math.min(canal.length - i, this.tamanho - this.usado);
      this.bloco.set(canal.subarray(i, i + n), this.usado);
      this.usado += n; i += n;
      if (this.usado === this.tamanho) {
        const saida = this.bloco;
        this.port.postMessage(saida, [saida.buffer]);
        this.bloco = new Float32Array(this.tamanho);
        this.usado = 0;
      }
    }
    return true;
  }
}
registerProcessor('captura-de-voz', CapturaDeVoz);
