import { useMemo, useState } from 'react';
import { Environment } from './types';
import { Modal } from './ui';
import { PeriodOption, periodOptions } from './statements';

interface Props {
  title?: string;
  subtitle?: string;
  defaultEnvironment: Environment;
  onDownload: (environment: Environment, option: PeriodOption) => Promise<void>;
  onClose: () => void;
}

// Pick a week or a month and the wallet, then download the PDF.
export default function StatementModal({ title = 'Download a statement', subtitle, defaultEnvironment, onDownload, onClose }: Props) {
  const options = useMemo(() => periodOptions(), []);
  const [choice, setChoice] = useState(options[2].id);
  const [environment, setEnvironment] = useState<Environment>(defaultEnvironment);
  const [state, setState] = useState<'idle' | 'busy' | 'done'>('idle');
  const [error, setError] = useState('');

  async function download() {
    setState('busy');
    setError('');
    try {
      await onDownload(environment, options.find((o) => o.id === choice)!);
      setState('done');
      setTimeout(() => setState('idle'), 1800);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not make the statement.');
      setState('idle');
    }
  }

  return (
    <Modal
      title={title}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="db-btn db-btn--ghost" onClick={onClose}>
            Close
          </button>
          <button type="button" className={`db-btn db-btn--primary db-dl${state === 'done' ? ' is-done' : ''}`} disabled={state === 'busy'} onClick={download}>
            {state === 'busy' && <span className="db-spinner" aria-hidden="true" />}
            {state === 'done' ? 'Downloaded ✓' : state === 'busy' ? 'Making PDF…' : 'Download PDF'}
          </button>
        </>
      }
    >
      <div className="db-form">
        {subtitle && <p className="db-muted">{subtitle}</p>}
        <div className="db-tabs" role="radiogroup" aria-label="Which wallet">
          {(['live', 'test'] as const).map((env) => (
            <button key={env} type="button" role="radio" aria-checked={environment === env} onClick={() => setEnvironment(env)}>
              {env === 'live' ? 'Live wallet' : 'Test wallet'}
            </button>
          ))}
        </div>
        <div className="db-periods" role="radiogroup" aria-label="Period">
          {options.map((o) => (
            <button key={o.id} type="button" role="radio" aria-checked={choice === o.id} className={choice === o.id ? 'is-on' : ''} onClick={() => setChoice(o.id)}>
              <strong>{o.label}</strong>
              <span>{o.range}</span>
            </button>
          ))}
        </div>
        <p className="db-muted">Every top-up, delivery charge, refund and adjustment, with the opening and closing balance.</p>
        {error && <p className="db-error">{error}</p>}
      </div>
    </Modal>
  );
}
