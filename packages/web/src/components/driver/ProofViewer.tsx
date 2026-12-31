import { useEffect, useState } from 'react';
import type { PodResponse } from '@homer-io/shared';
import { api, ApiError } from '../../api/client.js';
import { LoadingSpinner } from '../LoadingSpinner.js';
import { MapView, type LngLat } from '../map/index.js';
import { Modal } from '../Modal.js';
import './proof.css';

/** What the driver recorded at the door, for the office. */
export function ProofViewer({ orderId, onClose }: { orderId: string; onClose: () => void }) {
  const [proof, setProof] = useState<PodResponse | null>(null);
  const [problem, setProblem] = useState('');
  useEffect(() => {
    api.get<PodResponse>(`/pod/${orderId}`).then(setProof, (err) =>
      setProblem(err instanceof ApiError && err.status === 404 ? 'No photo and no signature for this stop.' : 'That did not work. Please try again.'));
  }, [orderId]);

  const at: LngLat | null = proof?.locationLat && proof.locationLng ? [Number(proof.locationLng), Number(proof.locationLat)] : null;
  return (
    <Modal open onClose={onClose} title="Proof">
      {problem ? <p>{problem}</p> : !proof ? <LoadingSpinner /> : (
        <div className="proof">
          <p>{new Date(proof.capturedAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}{proof.notes && <strong>{proof.notes}</strong>}</p>
          {proof.photoUrls.map((url) => <a key={url} href={url} target="_blank" rel="noreferrer"><img src={url} alt="At the door" /></a>)}
          {proof.signatureUrl && <figure><img src={proof.signatureUrl} alt="Signature" /><figcaption>Signature for {proof.recipientNameSigned}</figcaption></figure>}
          {at && <div className="proof-map"><MapView places={[{ id: 'door', at, kind: 'home' }]} controls={false} /></div>}
        </div>
      )}
    </Modal>
  );
}
