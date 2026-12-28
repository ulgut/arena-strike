// Placeholder until the WebRTC layer lands (next milestone).
export class Online {
  constructor(app) {
    this.app = app;
    const msg = () => { document.querySelector('#online-status').textContent = 'Online play is coming in the next build.'; };
    document.querySelector('#btn-host').onclick = msg;
    document.querySelector('#btn-join').onclick = msg;
  }
  startHostedMatch() {}
}
