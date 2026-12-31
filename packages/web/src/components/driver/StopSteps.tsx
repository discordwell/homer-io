import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { DriverStop } from '@homer-io/shared';
import { Icon, type IconName } from './icons.js';
import { shrinkPhoto } from './photo.js';
import { SignaturePad, type SignaturePadHandle } from './SignaturePad.js';
import { clock, clockSpan, mapsLink, missingProof, parcels, readStreet, type StopEnd, type Work } from './work.js';

export interface StepProps {
  stop: DriverStop;
  work: Work;
  onWork: (work: Work) => void;
  onEnd: (stop: DriverStop, end: StopEnd) => void;
  /** Takes the photo in place of the phone's camera. */
  takePhoto?: () => Promise<Blob>;
}

/** The screens between "I'm here" and the end of a stop, and the stop itself. */
export function StopSteps(props: StepProps & { place: string; now: number; back?: { label: string; go: () => void } }) {
  switch (props.work.step) {
    case 'go': case 'driving': case 'here': return <StopCard {...props} />;
    case 'photo': return <PhotoStep {...props} />;
    case 'sign': return <SignStep {...props} />;
    case 'trouble': return <TroubleStep {...props} />;
    case 'neighbor': return <TextStep key="neighbor" {...props} title="Which neighbor?" hint="House number or name" button="Next" needed
      onText={(who) => props.onWork({ ...props.work, step: 'here', left: `With a neighbor, ${who}` })} />;
    case 'other': return <TextStep key="other" {...props} title="What happened?" hint="A few words for the office" button="Save" needed
      onText={(reason) => props.onEnd(props.stop, { as: 'failed', reason, photo: props.work.photo })} />;
  }
}

// ---- The stop ----

function StopCard({ stop, work, onWork, onEnd, takePhoto, place, now, back }: Parameters<typeof StopSteps>[0]) {
  const to = (step: Work['step']) => onWork({ ...work, step });
  const { house, street, inside } = readStreet(stop.street);
  return (
    <>
      <div className="drv-stop">
        <div className="drv-when">
          <Promised stop={stop} now={now} />
          <span>{place}</span>
        </div>
        <h1 className="drv-where">
          {house && <><span className="drv-no" style={{ '--chars': house.length } as CSSProperties}>{house}</span> </>}
          <span className={street.length > 17 ? 'drv-street long' : 'drv-street'}>{street || 'No street given'}</span>
        </h1>
        {inside && <p className="drv-inside">{inside}</p>}
        <p className="drv-town">{stop.town}</p>
        {stop.note && <p className={`drv-note ${stop.note.length > 90 ? 'long' : ''}`}>{stop.note}</p>}
        <div className="drv-who">
          <div>
            <strong>{stop.name}</strong>
            <span>{[parcels(stop.parcels), stop.weight].filter(Boolean).join(', ')}</span>
          </div>
          {stop.phone && <a className="drv-round" href={`tel:${stop.phone}`} aria-label={`Call ${stop.name}`}><Icon name="phone" /></a>}
        </div>
        {stop.extras.length > 0 && <p className="drv-extras">{stop.extras.map((words) => <span key={words}>{words}</span>)}</p>}
        {work.left && <p className="drv-left"><Icon name="people" size={20} />{work.left}
          <button type="button" onClick={() => onWork({ ...work, left: null })}>Undo</button></p>}
      </div>
      <div className="drv-foot">
        {back && <button type="button" className="drv-small" onClick={back.go}>{back.label}</button>}
        {work.step === 'go' && <>
          <a className="drv-go" href={mapsLink(stop)} target="_blank" rel="noreferrer" onClick={() => to('driving')}><Icon name="go" />Drive there</a>
          <button type="button" className="drv-second" onClick={() => to('here')}>I'm here</button>
        </>}
        {work.step === 'driving' && <>
          <button type="button" className="drv-go" onClick={() => to('here')}>I'm here</button>
          <a className="drv-second" href={mapsLink(stop)} target="_blank" rel="noreferrer">Show the way again</a>
        </>}
        {work.step === 'here' && <>
          <Finish {...{ stop, work, onWork, onEnd, takePhoto }} />
          <button type="button" className="drv-second" onClick={() => to('trouble')}>Not home, or a problem</button>
        </>}
      </div>
    </>
  );
}

function Promised({ stop, now }: { stop: DriverStop; now: number }) {
  const { from, until } = stop;
  if (!from && !until) return <strong>Any time</strong>;
  const left = until ? Date.parse(until) - now : Infinity;
  const tone = left < 0 ? 'late' : left < 15 * 60_000 ? 'soon' : '';
  return (
    <strong className={tone}>
      {from && until ? clockSpan(from, until) : until ? `by ${clock(until)}` : `after ${clock(from!)}`}
      {left < 0 && ', late'}
    </strong>
  );
}

/** A green button takes the place of "I'm here", so the second tap of a double tap must not count for it. */
const ARM_MS = 500;

/** The green button: the next proof the order asks for, or the end. */
function Finish({ stop, work, onWork, onEnd, takePhoto }: StepProps) {
  const armed = useRef(false);
  useEffect(() => {
    const timer = setTimeout(() => { armed.current = true; }, ARM_MS);
    return () => clearTimeout(timer);
  }, []);
  switch (missingProof(stop, work)) {
    case 'photo': return <PhotoButton className="drv-go done" takePhoto={takePhoto} onPhoto={(photo) => onWork({ ...work, photo, step: 'photo' })}>Take a photo</PhotoButton>;
    case 'sign': return <button type="button" className="drv-go done" onClick={() => onWork({ ...work, step: 'sign' })}><Icon name="pen" />Signature</button>;
    case null: return (
      <button type="button" className="drv-go done" onClick={() => { if (armed.current) onEnd(stop, { as: 'delivered', left: work.left, photo: work.photo, signature: work.signature }); }}>
        <Icon name="check" />Delivered
      </button>
    );
  }
}

// ---- Photo ----

function PhotoButton({ className, takePhoto, onPhoto, children }: {
  className: string; takePhoto?: () => Promise<Blob>; onPhoto: (photo: Blob) => void; children: ReactNode;
}) {
  const [bad, setBad] = useState(false);
  const take = async (source: Blob | Promise<Blob>) => {
    setBad(false);
    try { onPhoto(await shrinkPhoto(await source)); } catch { setBad(true); }
  };
  const label = bad ? 'Try the photo again' : children;
  if (takePhoto) return <button type="button" className={className} onClick={() => void take(takePhoto())}><Icon name="camera" />{label}</button>;
  return (
    <label className={className}>
      <Icon name="camera" />{label}
      <input type="file" accept="image/*" capture="environment" onChange={(e) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (file) void take(file);
      }} />
    </label>
  );
}

function PhotoStep({ stop, work, onWork, onEnd, takePhoto }: StepProps) {
  return (
    <>
      <StepHead title="Good photo?" onBack={() => onWork({ ...work, photo: null, step: 'here' })} />
      <Photo blob={work.photo} />
      <div className="drv-foot">
        <Finish {...{ stop, work, onWork, onEnd, takePhoto }} />
        <PhotoButton className="drv-second" takePhoto={takePhoto} onPhoto={(photo) => onWork({ ...work, photo })}>Take it again</PhotoButton>
      </div>
    </>
  );
}

function Photo({ blob, small }: { blob: Blob | null; small?: boolean }) {
  if (!blob) return null;
  const show = (img: HTMLImageElement | null) => {
    if (!img) return;
    const url = URL.createObjectURL(blob);
    img.src = url;
    return () => URL.revokeObjectURL(url);
  };
  return <img ref={show} className={small ? 'drv-thumb' : 'drv-photo'} alt="The photo just taken" />;
}

// ---- Signature ----

function SignStep({ stop, work, onWork, onEnd }: StepProps) {
  const pad = useRef<SignaturePadHandle>(null);
  const [drawn, setDrawn] = useState(false);
  const accept = async () => {
    const signature = await pad.current?.read();
    if (signature) onEnd(stop, { as: 'delivered', left: work.left, photo: work.photo, signature });
  };
  return (
    <>
      <StepHead title={work.left ? 'Sign here' : `${stop.name}, sign here`} onBack={() => onWork({ ...work, step: 'here' })} />
      <SignaturePad ref={pad} onDrawn={setDrawn} />
      <div className="drv-foot">
        <button type="button" className="drv-go done" disabled={!drawn} onClick={() => void accept()}><Icon name="check" />Delivered</button>
        <button type="button" className="drv-second" disabled={!drawn} onClick={() => pad.current?.clear()}>Clear</button>
      </div>
    </>
  );
}

// ---- Nobody home, or a problem ----

const REASONS: Array<[IconName, string]> = [
  ['bell', 'Nobody home'], ['hand', 'Refused'], ['pin', 'Wrong address'], ['broken', 'Damaged'],
];

function TroubleStep({ stop, work, onWork, onEnd, takePhoto }: StepProps) {
  const fail = (reason: string) => onEnd(stop, { as: 'failed', reason, photo: work.photo });
  return (
    <>
      <StepHead title="What happened?" onBack={() => onWork({ ...work, step: 'here' })} />
      <div className="drv-choices">
        <p>It stays here</p>
        {!stop.needsSignature && <Choice icon="door" label="At the door" onPick={() => onWork({ ...work, step: 'here', left: 'At the door' })} />}
        <Choice icon="people" label="With a neighbor" onPick={() => onWork({ ...work, step: 'neighbor' })} />
        <p>I take it back</p>
        {REASONS.map(([icon, reason]) => <Choice key={reason} icon={icon} label={reason} onPick={() => fail(reason)} />)}
        <Choice icon="more" label="Something else" onPick={() => onWork({ ...work, step: 'other' })} />
      </div>
      <div className="drv-foot">
        <div className="drv-extra">
          <Photo blob={work.photo} small />
          <PhotoButton className="drv-second" takePhoto={takePhoto} onPhoto={(photo) => onWork({ ...work, photo })}>
            {work.photo ? 'Another photo' : 'Add a photo'}
          </PhotoButton>
        </div>
      </div>
    </>
  );
}

function Choice({ icon, label, onPick }: { icon: IconName; label: string; onPick: () => void }) {
  return <button type="button" className="drv-choice" onClick={onPick}><Icon name={icon} />{label}</button>;
}

function TextStep({ work, onWork, title, hint, button, needed, onText }: StepProps & {
  title: string; hint: string; button: string; needed?: boolean; onText: (text: string) => void;
}) {
  const [text, setText] = useState('');
  const words = text.trim();
  return (
    <form className="drv-form" onSubmit={(e) => { e.preventDefault(); if (words || !needed) onText(words); }}>
      <StepHead title={title} onBack={() => onWork({ ...work, step: 'trouble' })} />
      <input className="drv-text" value={text} onChange={(e) => setText(e.target.value)} placeholder={hint} aria-label={hint} maxLength={200} autoFocus enterKeyHint="done" />
      <div className="drv-foot"><button type="submit" className="drv-go" disabled={needed && !words}>{button}</button></div>
    </form>
  );
}

function StepHead({ title, onBack }: { title: string; onBack: () => void }) {
  return (
    <div className="drv-step">
      <button type="button" className="drv-round" onClick={onBack} aria-label="Back"><Icon name="back" /></button>
      <h1>{title}</h1>
    </div>
  );
}
