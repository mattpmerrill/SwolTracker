import { Check, Loader2 } from 'lucide-react';
import Button from '../../ui/Button';
import { REQUIRED_FIELDS, FIELD_LABELS } from '../status';

function formatValue(key, value) {
  if (value === null || value === undefined || value === '') return null;
  if (Array.isArray(value)) return value.length ? value.join(', ') : null;
  if (key === 'weight_lbs') return `${value} lbs`;
  return String(value);
}

export default function ConfirmScreen({ agentOnboarding }) {
  const { profile, equipment, missingFields, done, pollTimeout, handleBack, onComplete } = agentOnboarding;

  if (done) {
    return (
      <div>
        <h2 className="type-title text-3xl text-chalk">You’re set up</h2>
        <p className="mt-3 text-base text-ash">Your agent finished onboarding.</p>
        <Button variant="primary" onClick={onComplete} className="w-full mt-8">Start training</Button>
      </div>
    );
  }

  const progressCount = REQUIRED_FIELDS.length - missingFields.length;
  const total = REQUIRED_FIELDS.length;
  const rows = [
    ...REQUIRED_FIELDS.map((field) => ({ key: field, label: FIELD_LABELS[field], value: formatValue(field, profile ? profile[field] : null) })),
    { key: 'equipment', label: 'Equipment', value: equipment.length > 0 ? equipment.join(', ') : null },
  ];

  return (
    <div>
      <h2 className="type-title text-3xl text-chalk">Your agent is working</h2>
      <p className="mt-3 text-base text-ash">Answer your agent’s questions. Each field fills in here as it saves.</p>

      <p className="mt-6 flex items-center gap-2 text-sm text-chalk" role="status">
        <Loader2 aria-hidden="true" className="w-4 h-4 motion-safe:animate-spin" />
        {progressCount} of {total} fields
      </p>
      <ul className="mt-3 border-t border-line">
        {rows.map((row) => (
          <li key={row.key} className="flex items-start gap-3 py-3 border-b border-line">
            <span
              aria-hidden="true"
              className={`mt-0.5 w-5 h-5 shrink-0 rounded-full border inline-flex items-center justify-center ${row.value ? 'bg-chalk border-chalk text-ground' : 'border-edge'}`}
            >
              {row.value && <Check className="w-3.5 h-3.5" strokeWidth={3} />}
            </span>
            <span className="text-base text-ash">{row.label}</span>
            <span className={`flex-1 min-w-0 text-right text-base break-words ${row.value ? 'text-chalk' : 'text-ash'}`}>
              {row.value || 'Waiting'}
            </span>
          </li>
        ))}
      </ul>

      {pollTimeout && (
        <p className="mt-4 text-base text-warn">
          Still waiting? Make sure your agent has the MCP config from the previous screen. Then ask it to run
          onboarding again.
        </p>
      )}

      <Button onClick={handleBack} className="mt-8">Back to config</Button>
    </div>
  );
}
