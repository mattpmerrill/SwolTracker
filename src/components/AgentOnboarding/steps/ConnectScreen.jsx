import { Check, Copy } from 'lucide-react';
import Button from '../../ui/Button';
import IconButton from '../../ui/IconButton';

export default function ConnectScreen({ agentOnboarding }) {
  const {
    apiKey, apiKeyCopied, setApiKeyCopied,
    configCopied, setConfigCopied,
    copyToClipboard, handleGoToConfirm, handleBack,
  } = agentOnboarding;

  const mcpUrl = `${window.location.origin}/api/mcp`;
  const configJson = apiKey
    ? JSON.stringify({ swoltracker: { url: mcpUrl, headers: { Authorization: `Bearer ${apiKey}` } } }, null, 2)
    : '';

  return (
    <div>
      <h2 className="type-title text-3xl text-chalk">Paste this into your agent</h2>
      <p className="mt-3 text-base text-ash">
        Your agent will read your SwolTracker skill, interview you, and write your profile as you answer.
      </p>

      <div className="mt-6 space-y-6">
        <div>
          <p className="text-sm font-semibold text-chalk mb-2">API key</p>
          <div className="flex items-center gap-2">
            <code className="flex-1 min-w-0 min-h-12 flex items-center text-sm text-chalk bg-raise rounded-control px-3 font-mono overflow-x-auto whitespace-nowrap">{apiKey || '...'}</code>
            <IconButton label="Copy API key" onClick={() => copyToClipboard(apiKey || '', setApiKeyCopied)} disabled={!apiKey}>
              {apiKeyCopied ? <Check aria-hidden="true" className="w-5 h-5 text-chalk" /> : <Copy aria-hidden="true" className="w-5 h-5" />}
            </IconButton>
          </div>
          <p className="text-sm text-warn mt-2">Save this. It is not shown again.</p>
        </div>

        <div>
          <div className="flex items-center justify-between gap-2 mb-2">
            <p className="text-sm font-semibold text-chalk">MCP config</p>
            <Button variant="secondary" onClick={() => copyToClipboard(configJson, setConfigCopied)} disabled={!configJson}>
              {configCopied ? <Check aria-hidden="true" className="w-4 h-4" /> : <Copy aria-hidden="true" className="w-4 h-4" />}
              {configCopied ? 'Copied' : 'Copy'}
            </Button>
          </div>
          <pre className="text-sm text-chalk bg-raise rounded-control px-3 py-3 font-mono overflow-x-auto whitespace-pre">{configJson || '...'}</pre>
        </div>

        <div className="border-t border-line pt-4">
          <p className="text-base text-ash">Once your agent has the config, tell it:</p>
          <p className="mt-1 text-base text-chalk">“I just set up SwolTracker. Please interview me and complete onboarding.”</p>
        </div>
      </div>

      <div className="flex gap-3 mt-8">
        <Button onClick={handleBack}>Back</Button>
        <Button variant="primary" onClick={handleGoToConfirm} className="flex-1">My agent is ready</Button>
      </div>
    </div>
  );
}
