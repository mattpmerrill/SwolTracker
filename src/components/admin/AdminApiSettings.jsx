import { useState, useEffect } from 'react';
import { Save, CheckCircle, AlertCircle, Loader2, Sparkles, Bot, Zap, Globe } from 'lucide-react';
import { buildChadPriceSetting, normalizeRollout, parseChadPrice, ROLLOUT_OPTIONS } from '../../utils/chadUsage';
import { CHECKIN_SHELVED } from '../../../shared/checkin-contract';

const PROVIDERS = [
  {
    id: 'openai',
    name: 'OpenAI',
    icon: Sparkles,
    color: 'bg-raise-2 text-chalk',
    bgColor: 'bg-raise-2',
    borderColor: 'border-line',
    textColor: 'text-chalk',
    models: ['gpt-4o', 'gpt-4o-mini', 'gpt-4-turbo']
  },
  {
    id: 'claude',
    name: 'Claude (Anthropic)',
    icon: Bot,
    color: 'bg-raise-2 text-chalk',
    bgColor: 'bg-raise-2',
    borderColor: 'border-line',
    textColor: 'text-chalk',
    models: ['claude-3-5-sonnet-latest', 'claude-3-haiku-20240307', 'claude-3-opus-latest']
  },
  {
    id: 'gemini',
    name: 'Gemini (Google)',
    icon: Zap,
    color: 'bg-raise-2 text-chalk',
    bgColor: 'bg-raise-2',
    borderColor: 'border-line',
    textColor: 'text-chalk',
    models: ['gemini-1.5-pro', 'gemini-1.5-flash', 'gemini-pro']
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    icon: Globe,
    color: 'bg-raise-2 text-chalk',
    bgColor: 'bg-raise-2',
    borderColor: 'border-line',
    textColor: 'text-chalk',
    models: ['openrouter/auto', 'openrouter/anthropic/claude-3-haiku', 'openrouter/anthropic/claude-3-sonnet', 'openrouter/google/gemini-2.0-flash-exp', 'openrouter/meta-llama/llama-3-8b-instruct']
  }
];

const AdminApiSettings = ({ db }) => {
  const [selectedProvider, setSelectedProvider] = useState('openai');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState(null);
  const [openrouterModel, setOpenrouterModel] = useState('openrouter/auto');
  const [savingModel, setSavingModel] = useState(false);
  const [chadModel, setChadModel] = useState('');
  const [savingChadModel, setSavingChadModel] = useState(false);
  const [chadPriceIn, setChadPriceIn] = useState('');
  const [chadPriceOut, setChadPriceOut] = useState('');
  const [savingChadPrice, setSavingChadPrice] = useState(false);
  const [chadRollout, setChadRollout] = useState('admin');
  const [savingRollout, setSavingRollout] = useState(false);

  const loadSettings = async () => {
    setLoading(true);
    try {
      const allSettings = await db.getAllAppSettings();
      const settingsMap = {};
      allSettings.forEach(s => {
        settingsMap[s.key] = s.value;
      });

      // Get current provider
      const currentProvider = settingsMap['llm_provider'] || 'openai';
      setSelectedProvider(currentProvider);

      // Load OpenRouter model override
      const savedModel = settingsMap['llm_model_openrouter'];
      if (savedModel && savedModel.trim() !== '') {
        setOpenrouterModel(savedModel.trim());
      }

      setChadModel((settingsMap['chad_model'] || '').trim());

      const chadPrice = parseChadPrice(settingsMap['chad_price_per_mtok']);
      setChadPriceIn(chadPrice ? String(chadPrice.input) : '');
      setChadPriceOut(chadPrice ? String(chadPrice.output) : '');
      setChadRollout(normalizeRollout(settingsMap['chad_checkin_rollout']));
    } catch (err) {
      console.error('Error loading settings:', err);
      setMessage({ type: 'error', text: 'Failed to load settings' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadSettings();
  }, []);

  const handleSelectProvider = async (providerId) => {
    setSaving(true);
    setMessage(null);

    try {
      const success = await db.saveAppSetting('llm_provider', providerId);
      if (success) {
        setSelectedProvider(providerId);
        setMessage({ type: 'success', text: `Switched to ${PROVIDERS.find(p => p.id === providerId).name}` });
      } else {
        setMessage({ type: 'error', text: 'Failed to change provider' });
      }
    } catch (err) {
      console.error('Error changing provider:', err);
      setMessage({ type: 'error', text: err.message || 'Failed to change provider' });
    } finally {
      setSaving(false);
    }
  };

  const handleSaveOpenRouterModel = async (model) => {
    setSavingModel(true);
    setMessage(null);
    try {
      const success = await db.saveAppSetting('llm_model_openrouter', model);
      if (success) {
        setOpenrouterModel(model);
        setMessage({ type: 'success', text: `OpenRouter model updated to ${model}` });
      } else {
        setMessage({ type: 'error', text: 'Failed to save model selection' });
      }
    } catch (err) {
      setMessage({ type: 'error', text: err.message || 'Failed to save model selection' });
    } finally {
      setSavingModel(false);
    }
  };

  const handleSaveChadModel = async () => {
    setSavingChadModel(true);
    setMessage(null);
    try {
      const value = chadModel.trim();
      const success = await db.saveAppSetting('chad_model', value);
      if (success) {
        setChadModel(value);
        setMessage({ type: 'success', text: value ? `Chad model set to ${value}` : 'Chad model reset to the default' });
      } else {
        setMessage({ type: 'error', text: 'Failed to save Chad model' });
      }
    } catch (err) {
      setMessage({ type: 'error', text: err.message || 'Failed to save Chad model' });
    } finally {
      setSavingChadModel(false);
    }
  };

  const handleSaveChadPrice = async () => {
    const built = buildChadPriceSetting(chadPriceIn, chadPriceOut);
    if (!built.ok) {
      setMessage({ type: 'error', text: built.error });
      return;
    }
    setSavingChadPrice(true);
    setMessage(null);
    try {
      // Both rates go in one value so a call is never priced with half a rate.
      const success = await db.saveAppSetting('chad_price_per_mtok', built.value);
      if (success) {
        setChadPriceIn(String(built.price.input));
        setChadPriceOut(String(built.price.output));
        setMessage({ type: 'success', text: `Chad prices saved: $${built.price.input} in, $${built.price.output} out per million tokens` });
      } else {
        setMessage({ type: 'error', text: 'Failed to save Chad prices' });
      }
    } catch (err) {
      setMessage({ type: 'error', text: err.message || 'Failed to save Chad prices' });
    } finally {
      setSavingChadPrice(false);
    }
  };

  const handleSaveRollout = async () => {
    setSavingRollout(true);
    setMessage(null);
    try {
      const success = await db.saveAppSetting('chad_checkin_rollout', chadRollout);
      if (success) {
        setMessage({ type: 'success', text: chadRollout === 'all' ? 'Weekly check-ins are open to everyone' : 'Weekly check-ins are admin only' });
      } else {
        setMessage({ type: 'error', text: 'Failed to save rollout' });
      }
    } catch (err) {
      setMessage({ type: 'error', text: err.message || 'Failed to save rollout' });
    } finally {
      setSavingRollout(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <Loader2 className="w-8 h-8 motion-safe:animate-spin text-chalk" />
      </div>
    );
  }

  const currentProvider = PROVIDERS.find(p => p.id === selectedProvider);

  return (
    <div className="space-y-8 max-w-4xl mx-auto">
      <div>
        <h2 className="type-title text-2xl text-chalk mb-2">LLM Provider Settings</h2>
        <p className="text-ash">
          Choose your AI provider and model for workout generation.
        </p>
      </div>

      {/* Message */}
      {message && (
        <div className={`p-4 rounded-control flex items-center gap-3 border animate-in slide-in-from-top-2 duration-300 ${message.type === 'success'
          ? 'bg-raise-2 border-line '
          : 'bg-raise-2 border-stop '
          }`}>
          {message.type === 'success' ? (
            <CheckCircle className="w-5 h-5 text-chalk" />
          ) : (
            <AlertCircle className="w-5 h-5 text-stop" />
          )}
          <span className={message.type === 'success' ? 'text-chalk' : 'text-stop font-medium'}>
            {message.text}
          </span>
        </div>
      )}

      {/* Provider Selection */}
      <div className="bg-raise rounded-control p-8 border border-line">
        <h3 className="font-semibold text-chalk mb-6">Select AI Provider</h3>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {PROVIDERS.map(provider => {
            const Icon = provider.icon;
            const isSelected = selectedProvider === provider.id;

            return (
              <button
                key={provider.id}
                onClick={() => handleSelectProvider(provider.id)}
                disabled={saving}
                className={`relative p-5 rounded-control border-2 transition-all duration-300 text-left group
                  ${isSelected
                    ? `${provider.bgColor} ${provider.borderColor} `
                    : 'bg-ground border-line hover:border-line hover:bg-raise-2'
                  }
                  disabled:opacity-50 disabled:cursor-not-allowed
                `}
              >
                {isSelected && (
                  <div className="absolute top-3 right-3">
                    <CheckCircle className={`w-5 h-5 ${provider.textColor}`} />
                  </div>
                )}
                <div className={`p-3 rounded-control ${provider.color} w-fit mb-3`}>
                  <Icon className="w-6 h-6 text-chalk" />
                </div>
                <h4 className={`font-semibold mb-1 ${isSelected ? 'text-chalk' : 'text-chalk group-hover:text-chalk'}`}>
                  {provider.name}
                </h4>
              </button>
            );
          })}
        </div>
      </div>

      {/* Provider keys are server environment variables, not settings */}
      <p className="text-sm text-ash px-1">
        Provider API keys are set as server environment variables, not here.
      </p>

      {/* OpenRouter Model Selector — only shown when OpenRouter is selected */}
      {selectedProvider === 'openrouter' && (
        <div className="bg-raise rounded-control p-8 border border-line">
          <div className="flex items-center gap-4 mb-6">
            <div className="p-3 bg-raise-2 rounded-control">
              <Globe className="w-6 h-6 text-chalk" />
            </div>
            <div>
              <h3 className="text-lg font-semibold text-chalk">OpenRouter Model</h3>
              <p className="text-sm text-ash">Choose which model powers workout generation</p>
            </div>
          </div>

          <div className="space-y-4">
            {currentProvider.models.map((model) => (
              <button
                key={model}
                onClick={() => handleSaveOpenRouterModel(model)}
                disabled={savingModel}
                className={`w-full text-left p-4 rounded-control border-2 transition-all duration-200 flex items-center justify-between
                  ${openrouterModel === model
                    ? 'border-chalk bg-raise-2'
                    : 'border-line bg-ground hover:border-line'
                  }
                  disabled:opacity-50 disabled:cursor-not-allowed
`}
              >
                <div>
                  <span className="text-sm font-medium text-chalk">{model}</span>
                  {model === 'openrouter/auto' && (
                    <span className="ml-2 text-xs text-ash">(OpenRouter picks best available)</span>
                  )}
                </div>
                {openrouterModel === model && (
                  <CheckCircle className="w-5 h-5 text-chalk" />
                )}
              </button>
            ))}

            {/* Custom model input */}
            <div className="pt-4 border-t border-line">
              <p className="text-xs text-ash mb-3">
                Want a specific model? Enter any OpenRouter model ID directly.
              </p>
              <div className="flex gap-3">
                <input
                  type="text"
                  placeholder="e.g. openrouter/mistralai/mistral-7b-instruct"
                  className="flex-1 px-4 py-3 bg-ground rounded-control border border-line focus:outline-none focus:ring-2 focus:ring-chalk focus:border-edge transition-all text-sm text-chalk placeholder:text-ash"
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && e.target.value.trim()) {
                      handleSaveOpenRouterModel(e.target.value.trim());
                    }
                  }}
                />
                <button
                  onClick={() => {
                    const input = document.querySelector('input[placeholder*="mistralai"]');
                    if (input?.value.trim()) {
                      handleSaveOpenRouterModel(input.value.trim());
                    }
                  }}
                  disabled={savingModel}
                  className="px-5 py-3 bg-chalk text-ground rounded-control text-sm font-semibold transition-all disabled:opacity-50 flex items-center gap-2"
                >
                  {savingModel ? <Loader2 className="w-4 h-4 motion-safe:animate-spin" /> : <Save className="w-4 h-4" />}
                  Apply
                </button>
              </div>
              <p className="text-xs text-ash mt-2">
                Browse all available models at{' '}
                <a href="https://openrouter.ai/models" target="_blank" rel="noopener noreferrer" className="text-chalk hover:underline">
                  openrouter.ai/models
                </a>
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Chad model: read by /api/chad, which always routes through OpenRouter */}
      <div className="bg-raise rounded-control p-8 border border-line">
        <h3 className="font-semibold text-chalk mb-1">Chad model</h3>
        <p className="text-sm text-ash mb-4">Any OpenRouter model id with tool support</p>
        <div className="flex gap-3">
          <input
            type="text"
            value={chadModel}
            onChange={(e) => setChadModel(e.target.value)}
            placeholder="anthropic/claude-sonnet-5.5"
            aria-label="Chad model id"
            className="flex-1 px-4 py-3 bg-ground rounded-control border border-line focus:outline-none focus:ring-2 focus:ring-chalk focus:border-edge transition-all text-sm text-chalk placeholder:text-ash"
          />
          <button
            onClick={handleSaveChadModel}
            disabled={savingChadModel}
            className="px-5 py-3 bg-chalk text-ground rounded-control text-sm font-semibold transition-all disabled:opacity-50 flex items-center gap-2"
          >
            {savingChadModel ? <Loader2 className="w-4 h-4 motion-safe:animate-spin" /> : <Save className="w-4 h-4" />}
            Save
          </button>
        </div>
        <p className="text-xs text-ash mt-2">Leave empty to use the default.</p>
      </div>

      {/* Chad prices: the check-in meter multiplies tokens by these to get cost_usd */}
      <div className="bg-raise rounded-control p-8 border border-line">
        <h3 className="font-semibold text-chalk mb-1">Chad token prices</h3>
        <p className="text-sm text-ash mb-4">Dollars per million tokens, saved together. Used for the cost shown in the Chad tab.</p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label htmlFor="chad-price-in" className="block text-xs text-ash mb-1.5">Chad price, input $/M tokens</label>
            <input
              id="chad-price-in"
              type="number"
              inputMode="decimal"
              min="0"
              step="0.01"
              value={chadPriceIn}
              onChange={(e) => setChadPriceIn(e.target.value)}
              placeholder="3"
              className="w-full px-4 py-3 bg-ground rounded-control border border-line focus:outline-none focus:ring-2 focus:ring-chalk focus:border-edge transition-all text-sm text-chalk placeholder:text-ash"
            />
          </div>
          <div>
            <label htmlFor="chad-price-out" className="block text-xs text-ash mb-1.5">Chad price, output $/M tokens</label>
            <input
              id="chad-price-out"
              type="number"
              inputMode="decimal"
              min="0"
              step="0.01"
              value={chadPriceOut}
              onChange={(e) => setChadPriceOut(e.target.value)}
              placeholder="15"
              className="w-full px-4 py-3 bg-ground rounded-control border border-line focus:outline-none focus:ring-2 focus:ring-chalk focus:border-edge transition-all text-sm text-chalk placeholder:text-ash"
            />
          </div>
        </div>
        <button
          onClick={handleSaveChadPrice}
          disabled={savingChadPrice}
          className="mt-4 px-5 py-3 bg-chalk text-ground rounded-control text-sm font-semibold transition-all disabled:opacity-50 flex items-center gap-2"
        >
          {savingChadPrice ? <Loader2 className="w-4 h-4 motion-safe:animate-spin" /> : <Save className="w-4 h-4" />}
          Save prices
        </button>
        <p className="text-xs text-ash mt-2">Until both are set, check-in costs are recorded as $0.</p>
      </div>

      {/* Rollout: who may turn the weekly check-in on */}
      <div className="bg-raise rounded-control p-8 border border-line">
        <h3 className="font-semibold text-chalk mb-1">Weekly check-in rollout</h3>
        {CHECKIN_SHELVED ? (
          <p className="text-sm text-ash">Weekly check-ins are shelved, so this setting has no effect. See ADR-006 to bring them back.</p>
        ) : (<>
        <p className="text-sm text-ash mb-4">Admin only is the default. Switch to everyone once a real week has run cleanly.</p>
        <div className="flex gap-3">
          <select
            value={chadRollout}
            onChange={(e) => setChadRollout(e.target.value)}
            aria-label="Weekly check-in rollout"
            className="flex-1 px-4 py-3 bg-ground rounded-control border border-line focus:outline-none focus:ring-2 focus:ring-chalk focus:border-edge transition-all text-sm text-chalk"
          >
            {ROLLOUT_OPTIONS.map((option) => (
              <option key={option} value={option}>{option === 'all' ? 'Everyone' : 'Admin only'}</option>
            ))}
          </select>
          <button
            onClick={handleSaveRollout}
            disabled={savingRollout}
            className="px-5 py-3 bg-chalk text-ground rounded-control text-sm font-semibold transition-all disabled:opacity-50 flex items-center gap-2"
          >
            {savingRollout ? <Loader2 className="w-4 h-4 motion-safe:animate-spin" /> : <Save className="w-4 h-4" />}
            Save
          </button>
        </div>
        </>)}
      </div>

      {/* Available Models Info */}
      <div className="bg-raise rounded-control p-8 border border-line">
        <h3 className="font-semibold text-chalk mb-6">Available Models</h3>
        <div className="space-y-3">
          {currentProvider.models.map((model, idx) => (
            <div
              key={model}
              className={`flex justify-between items-center p-4 bg-ground rounded-control border border-line ${idx === 0 ? currentProvider.bgColor + ' ' + currentProvider.borderColor : ''}`}
            >
              <span className="text-ash text-sm">{model}</span>
              {idx === 0 && (
                <span className={`text-xs ${currentProvider.textColor} font-medium`}>Recommended</span>
              )}
            </div>
          ))}
        </div>
        <p className="text-xs text-ash mt-6 text-center">
          Model selection for different generation types can be configured in the prompt templates.
        </p>
      </div>
    </div>
  );
};

export default AdminApiSettings;
