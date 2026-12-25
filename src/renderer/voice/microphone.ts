/** The microphone, open for one take or while its level is looked at. Nothing it gives is kept. */
import { SAMPLE_RATE } from "./segment.ts";
import type { FromWorklet, ToWorklet, WorkletOptions } from "./worklet.ts";
import worklet from "./worklet.ts?worker&url";

export type MicrophoneFailure = "blocked" | "no_device" | "device_lost";

export interface Listener {
  phrase(samples: Float32Array): void;
  level(level: number): void;
  /** It stopped by itself; what was being said came before. */
  stopped(why: "silence" | "limit" | "device_lost"): void;
}
export interface Microphone {
  /** Resolves once what was being said was given. */
  finish(): Promise<void>;
  discard(): void;
}
export type OpenMicrophone = (
  device: string | null,
  listener: Listener,
  options?: WorkletOptions,
) => Promise<Microphone>;

/** Raw, as Whisper was taught: Chromium's own filters are for calls. */
const PLAIN = { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false };

async function stream(device: string | null): Promise<MediaStream> {
  const ask = (audio: MediaTrackConstraints) => navigator.mediaDevices.getUserMedia({ audio });
  try {
    if (!device) return await ask(PLAIN);
    // Unplugged since: the system's.
    return await ask({ ...PLAIN, deviceId: { exact: device } }).catch((error: DOMException) => {
      if (error.name === "NotAllowedError") throw error;
      return ask(PLAIN);
    });
  } catch (error) {
    const blocked = error instanceof DOMException && ["NotAllowedError", "SecurityError"].includes(error.name);
    throw blocked ? "blocked" : "no_device";
  }
}

/** Throws a `MicrophoneFailure`. */
export const openMicrophone: OpenMicrophone = async (device, listener, options = { levelOnly: false }) => {
  const source = await stream(device);
  const [track] = source.getTracks();
  // It plays nothing: no output device is opened.
  const silent = { sampleRate: SAMPLE_RATE, sinkId: { type: "none" } } as AudioContextOptions;
  const context = new AudioContext(silent);
  const close = () => {
    track?.stop();
    if (context.state !== "closed") void context.close();
  };
  try {
    await context.audioWorklet.addModule(worklet);
  } catch {
    close();
    throw "no_device";
  }
  const ear = new AudioWorkletNode(context, "ear", {
    numberOfOutputs: 0,
    channelCount: 1,
    channelCountMode: "explicit",
    processorOptions: options,
  });
  let done: () => void = () => {};
  const over = new Promise<void>((resolve) => {
    done = resolve;
  });
  let discarded = false;
  ear.port.onmessage = ({ data }: MessageEvent<FromWorklet>) => {
    if (data === "done") {
      close();
      done();
    } else if (discarded) {
      if ("phrase" in data) data.phrase.fill(0);
    } else if ("phrase" in data) listener.phrase(data.phrase);
    else if ("level" in data) listener.level(data.level);
    else {
      close();
      done();
      listener.stopped(data.stop);
    }
  };
  const tell = (message: ToWorklet) => {
    ear.port.postMessage(message);
    return over;
  };
  // Not told when Acta itself stops the track.
  track?.addEventListener("ended", () => void tell("finish").then(() => discarded || listener.stopped("device_lost")));
  context.createMediaStreamSource(source).connect(ear);
  void context.resume();
  return {
    finish: () => tell("finish"),
    discard: () => {
      discarded = true;
      void tell("discard");
      // The microphone is let go at once.
      track?.stop();
    },
  };
};

export interface InputDevice {
  id: string;
  name: string;
}
/** By their system names. The first two of Chromium's are the system's choice, which is a choice of its own here. */
export async function microphones(): Promise<InputDevice[]> {
  const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
  return devices
    .filter(
      ({ kind, deviceId, label }) => kind === "audioinput" && label && !/^(?:default|communications|)$/.test(deviceId),
    )
    .map(({ deviceId, label }) => ({ id: deviceId, name: label }));
}
