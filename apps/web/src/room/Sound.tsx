import type { FileRef } from '@threadbuz/contracts';
import { SOUND_SECONDS } from '@threadbuz/contracts';
import { useEffect, useRef, useState } from 'react';
import { deviceProblem } from '../data/call.ts';
import { useFileUrl } from '../lib/files.ts';
import { IconButton } from '../ui/Button.tsx';
import { Icon, Mic, Play, Square, X } from '../ui/Icon.tsx';

export const isSound = (file: Pick<FileRef, 'mime'>): boolean => file.mime.startsWith('audio/');
const lasting = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
/** The length stands in the name, because a recording doesn't know its own. */
const lengthIn = (name: string) => /(\d+)-(\d\d)\.\w+$/.exec(name)?.slice(1).join(':') ?? '';

/** Loads nothing until somebody wants to hear it. */
export function SoundMessage({ file }: { file: FileRef }) {
  const url = useFileUrl();
  const [source, setSource] = useState<string | null>(null);
  const [state, setState] = useState<'idle' | 'loading' | 'failed'>('idle');
  useEffect(() => () => void (source && URL.revokeObjectURL(source)), [source]);
  const play = async () => {
    setState('loading');
    try {
      const answer = await fetch(url(file.id));
      if (!answer.ok) throw new Error(String(answer.status));
      setSource(URL.createObjectURL(await answer.blob()));
      setState('idle');
    } catch {
      setState('failed');
    }
  };
  return (
    <div className="sound-message">
      {source ? <audio controls autoPlay src={source} aria-label="Voice message" /> : (
        <button type="button" className="btn" disabled={state === 'loading'} onClick={() => void play()}><Icon as={Play} size={16} />{state === 'failed' ? 'Couldn’t load it. Try again' : 'Voice message'} <small>{lengthIn(file.name)}</small></button>
      )}
    </div>
  );
}

const FORM = () => ['audio/webm;codecs=opus', 'audio/mp4'].find((type) => MediaRecorder.isTypeSupported(type));
export const canRecord = (): boolean => 'MediaRecorder' in window && Boolean(FORM());
/** Records until somebody is done, and hands over a file. Nothing leaves the browser before. */
export function Recorder({ onDone, onProblem, onClose }: { onDone: (file: File) => void; onProblem: (text: string) => void; onClose: () => void }) {
  const [seconds, setSeconds] = useState(0);
  const recorder = useRef<MediaRecorder | null>(null);
  const keep = useRef(false);
  const latest = useRef({ onDone, onProblem, onClose });
  useEffect(() => {
    latest.current = { onDone, onProblem, onClose };
  });
  useEffect(() => {
    let [gone, count] = [false, 0];
    let timer: ReturnType<typeof setInterval> | undefined;
    let stream: MediaStream | undefined;
    const parts: Blob[] = [];
    navigator.mediaDevices.getUserMedia({ audio: true }).then(
      (found) => {
        stream = found;
        if (gone) return found.getTracks().forEach((track) => track.stop());
        const work = new MediaRecorder(found, { mimeType: FORM()!, audioBitsPerSecond: 32_000 });
        recorder.current = work;
        work.ondataavailable = ({ data }) => void (data.size && parts.push(data));
        work.onstop = () => {
          clearInterval(timer);
          found.getTracks().forEach((track) => track.stop());
          const type = work.mimeType.split(';')[0]!;
          if (keep.current && parts.length) latest.current.onDone(new File(parts, `Voice message ${lasting(Math.max(1, count)).replace(':', '-')}.${type === 'audio/webm' ? 'webm' : 'm4a'}`, { type }));
          latest.current.onClose();
        };
        work.start(1000);
        timer = setInterval(() => {
          setSeconds(++count);
          if (count < SOUND_SECONDS) return;
          keep.current = true;
          work.stop();
        }, 1000);
      },
      (error: unknown) => {
        latest.current.onProblem(deviceProblem(error, 'microphone'));
        latest.current.onClose();
      },
    );
    return () => {
      gone = true;
      clearInterval(timer);
      if (recorder.current?.state === 'recording') recorder.current.stop();
      stream?.getTracks().forEach((track) => track.stop());
    };
  }, []);
  const end = (use: boolean) => {
    keep.current = use;
    if (recorder.current?.state === 'recording') recorder.current.stop();
    else onClose();
  };
  return (
    <div className="recorder" role="group" aria-label="Recording">
      <span className="recording"><Icon as={Mic} size={16} /><span role="timer">{lasting(seconds)}</span> of {lasting(SOUND_SECONDS)}</span>
      <span className="push" />
      <IconButton icon={X} label="Discard the recording" onClick={() => end(false)} />
      <button type="button" className="btn primary" onClick={() => end(true)}><Icon as={Square} size={14} />Done</button>
    </div>
  );
}
