// Short sounds for moves and captures, made in the browser so there are no files to load
'use strict';

const STORAGE_SOUND_KEY = 'boardsight_sounds';
let audio = null; // { context, move, capture }, made for the first sound

function isSoundOn() {
  return safeStorageGet(STORAGE_SOUND_KEY) !== 'off';
}

function setSoundOn(on) {
  safeStorageSet(STORAGE_SOUND_KEY, on ? 'on' : 'off');
  if (on) playMoveSound(false);
}

// A wooden tap: a low tone with a little noise, both fading quickly
function makeTaps(context, taps) {
  const rate = context.sampleRate;
  const buffer = context.createBuffer(1, Math.round(rate * 0.16), rate);
  const data = buffer.getChannelData(0);
  taps.forEach(function (tap) {
    for (let i = Math.round(tap.at * rate); i < data.length; i++) {
      const t = i / rate - tap.at;
      const tone = Math.sin(2 * Math.PI * tap.pitch * t) * Math.exp(-t * 60);
      const noise = (Math.random() * 2 - 1) * Math.exp(-t * 220);
      data[i] += (0.3 * tone + 0.14 * noise) * Math.min(1, t * 2000);
    }
  });
  return buffer;
}

function playMoveSound(isCapture) {
  if (!isSoundOn()) return;
  try {
    if (!audio) {
      const context = new (window.AudioContext || window.webkitAudioContext)();
      audio = {
        context: context,
        move: makeTaps(context, [{ at: 0, pitch: 260 }]),
        capture: makeTaps(context, [{ at: 0, pitch: 420 }, { at: 0.05, pitch: 230 }])
      };
    }
    if (audio.context.state !== 'running') audio.context.resume().catch(function () {});
    const source = audio.context.createBufferSource();
    source.buffer = isCapture ? audio.capture : audio.move;
    source.connect(audio.context.destination);
    source.start();
  } catch (_) {
    // No sound in this browser
  }
}
