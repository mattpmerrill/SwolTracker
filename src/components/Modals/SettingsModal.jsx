import { useState, useEffect } from 'react';
import { X, Check, Plus, Copy, Trash2, AlertCircle, ChevronDown } from 'lucide-react';
import { db } from '../../lib/supabase';
import PushSettings from '../PushSettings';
import ChadCheckinSettings from '../Chad/ChadCheckinSettings';
import { parseCalendarDate } from '../../utils/date';
import Button from '../ui/Button';
import IconButton from '../ui/IconButton';
import Sheet from '../ui/Sheet';
import Spinner from '../ui/Spinner';
import { FIELD, FOCUS_RING } from '../ui/styles';
import swoltrackerSkillGuide from '../../../SKILL.md?raw';

/**
 * Main settings modal
 */
export default function SettingsModal({
  isOpen,
  groupRole,
  groupLeader,
  currentUser,
  userId,
  workoutProgram,
  equipment,
  programStartDate,
  programStatus,
  isAdmin,
  supabase,
  checkin,
  onClose,
  onOpenProgramBuilder,
  onOpenAdmin,
  onOpenEquipment,
  onRemoveEquipment,
}) {
  if (!isOpen) return null;

  // Find next week without a program
  const getNextUnprogrammedWeek = () => {
    let nextWeek = 1;
    while (workoutProgram[nextWeek]) nextWeek++;
    return nextWeek;
  };

  return (
    <Sheet title="Settings" closeLabel="Close settings" onClose={onClose}>
      <div className="divide-y divide-line">
        <Section title="Your program">
          <YourProgram status={programStatus} />
          <p className="mt-1 text-sm text-ash">
            Started {parseCalendarDate(programStartDate).toLocaleDateString('en-US', {
              weekday: 'long',
              month: 'long',
              day: 'numeric',
              year: 'numeric'
            })}
          </p>

          {groupRole === 'member' ? (
            <p className="mt-3 text-sm text-ash">
              Following {groupLeader?.name}’s program. Leave the group to generate your own workouts.
            </p>
          ) : (
            <>
              <Button
                variant="primary"
                className="w-full mt-4"
                onClick={() => {
                  const nextWeek = getNextUnprogrammedWeek();
                  // Phase 3.7: default single week for continuity; modal can bump length
                  onOpenProgramBuilder(nextWeek, { weekCount: 1 });
                  onClose();
                }}
                disabled={currentUser !== userId}
              >
                Review and generate next week
              </Button>
              <p className="mt-2 text-sm text-ash">Built from your maxes and equipment.</p>
            </>
          )}
        </Section>

        {/* Workout reminders — standalone, not nested in agent sections */}
        <PushSettings />

        {/* Chad's weekly check-in: shown only when the server has it set up */}
        {checkin && <ChadCheckinSettings checkin={checkin} />}

        <Section
          title="Gym equipment"
          action={(
            <IconButton
              label="Add equipment"
              className="-mr-3"
              onClick={() => {
                onClose();
                onOpenEquipment();
              }}
            >
              <Plus aria-hidden="true" className="w-5 h-5" />
            </IconButton>
          )}
        >
          {equipment.length === 0 && <p className="text-sm text-ash">Nothing listed yet.</p>}
          <ul className="flex flex-wrap gap-2 mt-1">
            {equipment.map(item => (
              <li key={item} className="flex items-center rounded-full border border-line pl-4 text-sm">
                <span>{item}</span>
                <IconButton label={`Remove ${item}`} className="rounded-full" onClick={() => onRemoveEquipment(item)}>
                  <X aria-hidden="true" className="w-4 h-4" />
                </IconButton>
              </li>
            ))}
          </ul>
        </Section>

        {/* Admin Section - Only visible to admins */}
        {isAdmin && (
          <div className="py-5">
            <Button
              className="w-full"
              onClick={() => {
                onClose();
                onOpenAdmin();
              }}
            >
              Open admin area
            </Button>
          </div>
        )}

        {/* Everything about the lifter's own agent comes last: set up once, rarely revisited */}
        <Section title="Your AI agent" hint="Connect your own agent to read and log workouts.">
          <div className="space-y-6">
            {supabase && <AgentKeysSection supabase={supabase} />}
            <AgentPromptLibrarySection />
            {/* Audit log of recent MCP tool calls */}
            {supabase && <AgentActivitySection supabase={supabase} />}
          </div>
        </Section>

        <Credits />
      </div>
    </Sheet>
  );
}

function Section({ title, hint, action, children }) {
  return (
    <section className="py-5">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-lg font-semibold">{title}</h3>
        {action}
      </div>
      {hint && <p className="text-sm text-ash">{hint}</p>}
      <div className="mt-3">{children}</div>
    </section>
  );
}

function SubSection({ title, hint, children }) {
  return (
    <div>
      <h4 className="font-semibold">{title}</h4>
      {hint && <p className="text-sm text-ash">{hint}</p>}
      <div className="mt-2">{children}</div>
    </div>
  );
}

function Credits() {
  const link = `underline underline-offset-2 hover:text-chalk rounded ${FOCUS_RING}`;
  return (
    <p className="pt-5 text-sm text-ash">
      Exercise figures: TalktoFit 3D Exercises by Mustafa Cihat Aykas
      {'\u00a0'}(<a className={link} href="/motion/LICENSE-talktofit.txt" target="_blank" rel="noreferrer">MIT</a>)
      {' '}and gym3d by devteamdrew
      {'\u00a0'}(<a className={link} href="/motion/LICENSE-gym3d.txt" target="_blank" rel="noreferrer">MIT</a>).
      {' '}Type: Archivo
      {'\u00a0'}(<a className={link} href="/licenses/ARCHIVO-OFL.txt" target="_blank" rel="noreferrer">OFL</a>).
    </p>
  );
}

/**
 * Where the lifter is in their program. Every word comes from buildProgramStatus; this lays it out.
 * Outside a program (finished, none, could not load) only the two summary lines are shown.
 */
function YourProgram({ status }) {
  const inProgram = status.kind === 'in_program';
  return (
    <div data-testid="settings-program">
      {inProgram ? (
        <>
          <p className="font-semibold">{status.programName}</p>
          <p className="text-sm text-chalk type-figure">
            {[status.headline, status.programRange].filter(Boolean).join(' \u00b7 ')}
          </p>
          {status.goal && <p className="text-sm text-ash mt-1">{status.goal}</p>}
          <p className="text-sm text-ash mt-1">{status.sessionsLabel}</p>
        </>
      ) : (
        <>
          <p className="font-semibold">{status.headline}</p>
          {status.subline && <p className="text-sm text-ash">{status.subline}</p>}
        </>
      )}
    </div>
  );
}

// ── Agent Keys Section ─────────────────────────────────────

function AgentKeysSection({ supabase }) {
  const [keys, setKeys] = useState([]);
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [newKey, setNewKey] = useState(null); // one-time display
  const [keyName, setKeyName] = useState('');
  const [copied, setCopied] = useState(null); // 'key' | 'config' | null

  useEffect(() => {
    loadKeys();
  }, []);

  async function loadKeys() {
    const { data } = await supabase
      .from('api_keys')
      .select('id, key_prefix, name, last_used_at, created_at, scopes')
      .is('revoked_at', null)
      .order('created_at', { ascending: false });
    setKeys(data || []);
    setLoading(false);
  }

  async function generateKey() {
    setGenerating(true);
    const { data, error } = await supabase.rpc('create_api_key', {
      p_name: keyName.trim() || 'My Agent',
      p_scopes: ['read', 'write:logs', 'write:program', 'coach'],
    });

    if (error || !data?.success) {
      alert(data?.error || error?.message || 'Failed to create key');
      setGenerating(false);
      return;
    }

    setNewKey(data.key);
    setKeyName('');
    setGenerating(false);
    loadKeys();
  }

  async function revokeKey(keyId) {
    const { data } = await supabase.rpc('revoke_api_key', { p_key_id: keyId });
    if (data?.success) {
      setKeys(prev => prev.filter(k => k.id !== keyId));
    }
  }

  function copyToClipboard(text, label) {
    navigator.clipboard.writeText(text);
    setCopied(label);
    setTimeout(() => setCopied(null), 2000);
  }

  function timeAgo(date) {
    if (!date) return 'Never used';
    const seconds = Math.floor((Date.now() - new Date(date).getTime()) / 1000);
    if (seconds < 60) return 'Just now';
    if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
    if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
    return `${Math.floor(seconds / 86400)}d ago`;
  }

  const mcpUrl = `${window.location.origin}/api/mcp`;

  // State 2: Key just created — show it once
  if (newKey) {
    const configSnippet = JSON.stringify({
      swoltracker: {
        url: mcpUrl,
        headers: { Authorization: `Bearer ${newKey}` },
      },
    }, null, 2);

    return (
      <SubSection title="Save your API key" hint="It will not be shown again.">
        <div className="flex items-center gap-1 rounded-control bg-ground pl-3 font-mono text-sm break-all">
          <span className="flex-1 py-3 select-all">{newKey}</span>
          <CopyButton label="Copy API key" copied={copied === 'key'} onClick={() => copyToClipboard(newKey, 'key')} />
        </div>

        <p className="text-sm text-ash mt-4 mb-2">Add to your agent&apos;s MCP config:</p>
        <div className="flex items-start gap-1 rounded-control bg-ground pl-3 font-mono text-xs">
          <pre className="flex-1 min-w-0 py-3 overflow-x-auto whitespace-pre">{configSnippet}</pre>
          <CopyButton label="Copy MCP config" copied={copied === 'config'} onClick={() => copyToClipboard(configSnippet, 'config')} />
        </div>

        <Button className="w-full mt-4" onClick={() => setNewKey(null)}>
          Done
        </Button>
      </SubSection>
    );
  }

  // State 1 & 3: No keys / existing keys
  return (
    <SubSection
      title="Keys"
      hint={keys.length > 0 ? `${keys.length} active key${keys.length > 1 ? 's' : ''}` : 'No key yet. Generate one to connect.'}
    >
      {loading ? (
        <div className="flex justify-center py-3 text-ash">
          <Spinner label="Loading keys" className="w-5 h-5" />
        </div>
      ) : (
        <>
          {/* Existing keys */}
          {keys.length > 0 && (
            <ul className="divide-y divide-line border-y border-line mb-3">
              {keys.map(k => (
                <li key={k.id} className="flex items-center gap-3 py-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium truncate">{k.name}</p>
                    <p className="text-sm text-ash truncate">
                      <code className="font-mono">{k.key_prefix}...</code> · {timeAgo(k.last_used_at)}
                    </p>
                    {Array.isArray(k.scopes) && k.scopes.length > 0 && (
                      <p className="text-xs font-mono text-ash">{k.scopes.join(' · ')}</p>
                    )}
                  </div>
                  <IconButton label={`Revoke key ${k.name}`} className="-mr-3 hover:text-stop" onClick={() => revokeKey(k.id)}>
                    <Trash2 aria-hidden="true" className="w-4 h-4" />
                  </IconButton>
                </li>
              ))}
            </ul>
          )}

          {/* Generate form */}
          <div className="flex gap-2">
            <input
              type="text"
              value={keyName}
              onChange={e => setKeyName(e.target.value)}
              placeholder="Key name"
              aria-label="Key name"
              maxLength={50}
              className={`${FIELD} flex-1 min-w-0`}
            />
            <Button onClick={generateKey} disabled={generating || keys.length >= 5} className="shrink-0">
              {generating ? <Spinner label="Creating key" className="w-5 h-5" /> : (keys.length > 0 ? 'New key' : 'Generate')}
            </Button>
          </div>
          {keys.length >= 5 && (
            <p className="text-sm text-ash mt-2">Max 5 keys. Revoke one to create another.</p>
          )}
        </>
      )}
    </SubSection>
  );
}

function CopyButton({ label, copied, onClick }) {
  return (
    <IconButton label={copied ? 'Copied' : label} onClick={onClick}>
      {copied
        ? <Check aria-hidden="true" className="w-4 h-4 text-chalk" />
        : <Copy aria-hidden="true" className="w-4 h-4" />}
    </IconButton>
  );
}

// ── Agent Prompt Library Section ─────────────────────────────────

const WEEKLY_REVIEW_PROMPT_TEXT = `Set up a weekly cron job (every Sunday at 8 PM) to review my SwolTracker progress. Each week:

1. Call \`get_training_history_summary\` to see my recent workout data
2. Call \`get_overload_recommendations\` to check which lifts are ready to progress
3. Call \`generate_weekly_summary\` for my completion stats
4. Call \`get_streak\` for my consistency streak
5. Analyze my performance and write a personalized coach note using \`send_coach_message\` with message_type "weekly_review" and include the week_number
6. If I need program adjustments based on my progress, use \`save_workout_program\` to update next week's exercises, then note the changes with \`send_coach_message\` using message_type "program_update"
7. If the \`cycle\` in the context bundle (or \`current_cycle\` in \`get_program_overview\`) is in its final week, review the whole program with me and plan the next one with different accessory work. Confirm it with me, save it, and declare it with \`set_program_cycle\`

Be encouraging but honest. Reference specific exercises and numbers from my data. Keep reviews under 500 words.`;

const ONBOARDING_PROMPT_TEXT = `I just set up SwolTracker. Please connect to the SwolTracker MCP server, read the SwolTracker skill guide, interview me, and complete onboarding.

Start by calling \`get_onboarding_status\` to see what is missing. Ask short grouped questions, then call \`update_profile\` as I answer. When all required fields are present, call \`complete_onboarding\` with my equipment list. After onboarding is complete, generate and save my first 4 weeks of training with \`generate_workout_program\`.

Keep the interview fast and conversational.`;

const PROGRAM_GENERATION_PROMPT_TEXT = `Please create my next 4 weeks of SwolTracker programming.

1. Read the SwolTracker skill guide and call \`get_prompt_template\` for the programming philosophy
2. Call \`get_context_bundle\`, \`get_profile\`, \`get_maxes\`, and \`get_training_history_summary\`
3. Draft the program and confirm it with me before saving
4. Save the confirmed program with \`generate_workout_program\` (or \`save_workout_program\` week by week)
5. Call \`set_program_cycle\` once for those weeks with a name, a one-line goal, the first week and the number of weeks, so the app shows me "Week 2 of 4"
6. Send me a short summary through \`send_coach_message\` using message_type "program_update"

Use my available equipment, workout days, goals, current maxes, and recent performance.`;

function buildMcpConfigPrompt(origin) {
  const configSnippet = JSON.stringify({
    swoltracker: {
      url: `${origin}/api/mcp`,
      headers: { Authorization: 'Bearer swol_YOUR_API_KEY' },
    },
  }, null, 2);

  return `Add SwolTracker to your MCP config. Replace \`swol_YOUR_API_KEY\` with my real key from SwolTracker Settings.

${configSnippet}

After connecting, read the SwolTracker skill guide and call \`get_context_bundle\` to understand my current workout state.`;
}

function AgentPromptLibrarySection() {
  const [copied, setCopied] = useState(null);
  const [expanded, setExpanded] = useState(null);
  const origin = typeof window === 'undefined' ? 'https://swol-tracker.vercel.app' : window.location.origin;

  const prompts = [
    {
      id: 'skill',
      title: 'Agent Skill Guide',
      description: 'The full SwolTracker operating manual for any MCP-aware agent',
      content: swoltrackerSkillGuide,
    },
    {
      id: 'config',
      title: 'MCP Config Reminder',
      description: 'Connection snippet with the current SwolTracker MCP endpoint',
      content: buildMcpConfigPrompt(origin),
    },
    {
      id: 'onboarding',
      title: 'Onboarding Prompt',
      description: 'Tell an agent to interview the user and finish setup',
      content: ONBOARDING_PROMPT_TEXT,
    },
    {
      id: 'program',
      title: 'Program Generation Prompt',
      description: 'Tell an agent to create and save a confirmed 4-week program',
      content: PROGRAM_GENERATION_PROMPT_TEXT,
    },
    {
      id: 'weekly',
      title: 'Weekly Review Cron',
      description: 'Tell an agent to schedule recurring coaching reviews',
      content: WEEKLY_REVIEW_PROMPT_TEXT,
    },
  ];

  function copyPrompt(prompt) {
    navigator.clipboard.writeText(prompt.content);
    setCopied(prompt.id);
    setTimeout(() => setCopied(null), 2000);
  }

  return (
    <SubSection title="Instructions" hint="Prompts to copy when your agent needs a reminder.">
      <ul className="divide-y divide-line border-y border-line">
        {prompts.map(prompt => {
          const isExpanded = expanded === prompt.id;
          return (
            <li key={prompt.id}>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setExpanded(isExpanded ? null : prompt.id)}
                  aria-expanded={isExpanded}
                  className={`min-w-0 flex-1 min-h-14 flex items-center gap-3 py-2 text-left rounded-control ${FOCUS_RING}`}
                >
                  <ChevronDown aria-hidden="true" className={`w-4 h-4 shrink-0 text-ash transition-transform motion-reduce:transition-none ${isExpanded ? '' : '-rotate-90'}`} />
                  <span className="min-w-0">
                    <span className="block text-sm font-medium">{prompt.title}</span>
                    <span className="block text-sm text-ash">{prompt.description}</span>
                  </span>
                </button>
                <Button variant="quiet" className="shrink-0 -mr-3 px-3 text-sm" aria-label={`Copy ${prompt.title}`} onClick={() => copyPrompt(prompt)}>
                  {copied === prompt.id ? 'Copied' : 'Copy'}
                </Button>
              </div>
              {isExpanded && (
                <pre className="mb-3 rounded-control bg-ground p-3 text-xs font-mono whitespace-pre-wrap overflow-y-auto max-h-48 leading-relaxed">{prompt.content}</pre>
              )}
            </li>
          );
        })}
      </ul>
    </SubSection>
  );
}

// ── Agent Activity Section ─────────────────────────────────

function auditTimeAgo(date) {
  const seconds = Math.floor((Date.now() - new Date(date).getTime()) / 1000);
  if (seconds < 60) return 'Just now';
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  return `${Math.floor(seconds / 86400)}d ago`;
}

function AgentActivitySection({ supabase }) {
  const [rows, setRows] = useState([]);
  const [hasKeys, setHasKeys] = useState(false);
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    async function load() {
      const { data: keyCheck } = await supabase
        .from('api_keys')
        .select('id')
        .is('revoked_at', null)
        .limit(1);
      if (!keyCheck || keyCheck.length === 0) {
        setHasKeys(false);
        setLoading(false);
        return;
      }
      setHasKeys(true);
      const data = await db.getMyToolCallAudit(50);
      setRows(data);
      setLoading(false);
    }
    load();
  }, []);

  if (!hasKeys && !loading) return null;

  const visible = expanded ? rows : rows.slice(0, 10);

  return (
    <SubSection title="Activity" hint="Recent MCP tool calls from your agents.">
      {loading ? (
        <div className="flex justify-center py-3 text-ash">
          <Spinner label="Loading activity" className="w-5 h-5" />
        </div>
      ) : rows.length === 0 ? (
        <p className="text-sm text-ash">No tool calls yet.</p>
      ) : (
        <>
          <ul className="divide-y divide-line border-y border-line">
            {visible.map(row => (
              <li key={row.id} className="flex items-center gap-2 py-2.5 text-sm">
                {row.ok ? (
                  <Check aria-label="Succeeded" className="w-4 h-4 text-ash shrink-0" />
                ) : (
                  <AlertCircle aria-label="Failed" className="w-4 h-4 text-stop shrink-0" />
                )}
                <code className="font-mono text-xs truncate flex-1">{row.tool_name}</code>
                {!row.ok && row.error_message && (
                  <span className="text-stop truncate max-w-[40%]" title={row.error_message}>
                    {row.error_message}
                  </span>
                )}
                <span className="text-ash shrink-0 type-figure">{auditTimeAgo(row.created_at)}</span>
              </li>
            ))}
          </ul>
          {rows.length > 10 && (
            <Button variant="quiet" className="w-full mt-1 text-sm" onClick={() => setExpanded(e => !e)}>
              {expanded ? 'Show less' : `Show all ${rows.length}`}
            </Button>
          )}
        </>
      )}
    </SubSection>
  );
}
