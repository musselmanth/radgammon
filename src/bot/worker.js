// The computer opponent's engine (engine.js) in a Web Worker, so its thinking never stalls the
// board. Loads the networks' weights once, then answers { id, kind, g, p, level, need } with
// { id, result } (or { id, error }). Kinds: play (the moves), double, take, beaver, acceptResign.
import { createEngine, choosePlay, shouldDouble, shouldTake, shouldBeaver, acceptResign } from './engine.js';

const load = (name) =>
  fetch(`/ai/${name}.f16`).then((r) => {
    if (!r.ok) throw new Error(`Couldn't load the computer player (${r.status})`);
    return r.arrayBuffer();
  });
const ready = Promise.all([load('contact'), load('race')]).then(([contact, race]) =>
  createEngine({ contact, race }),
);

const KINDS = {
  play: choosePlay,
  double: shouldDouble,
  take: shouldTake,
  beaver: shouldBeaver,
  acceptResign,
};

self.onmessage = async (e) => {
  const { id, kind, g, p, level, need } = e.data;
  try {
    const engine = await ready;
    self.postMessage({ id, result: KINDS[kind](engine, g, p, level, { need }) });
  } catch (err) {
    self.postMessage({ id, error: err.message });
  }
};
