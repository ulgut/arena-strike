// Classic (non-module) script: picks the Three.js build before any module loads.
// ?gpu=webgl forces WebGL2, ?gpu=webgpu forces WebGPU. Default is set by DEFAULT_GPU.
(function () {
  var DEFAULT_GPU = 'webgpu';
  var q = new URLSearchParams(location.search).get('gpu');
  var gpu = q || localStorage.getItem('fpsg1.gpu') || DEFAULT_GPU;
  // WebGPURenderer falls back to its own WebGL2 backend when navigator.gpu is missing.
  window.__GPU = gpu;
  var s = document.createElement('script');
  s.type = 'importmap';
  s.textContent = JSON.stringify({ imports: { three: gpu === 'webgpu' ? './vendor/three.webgpu.js' : './vendor/three.module.js' } });
  document.currentScript.after(s);
})();
