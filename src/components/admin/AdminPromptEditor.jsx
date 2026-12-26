import { useState, useEffect } from 'react';
import { FileText, Plus, Edit3, Trash2, Save, X, Loader2, CheckCircle, AlertCircle, ChevronDown, ChevronRight } from 'lucide-react';

const AdminPromptEditor = ({ db }) => {
  const [templates, setTemplates] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState(null);
  const [editingTemplate, setEditingTemplate] = useState(null);
  const [expandedTemplates, setExpandedTemplates] = useState({});
  const [isCreating, setIsCreating] = useState(false);
  const [newTemplate, setNewTemplate] = useState({ name: '', description: '', template: '' });

  const loadTemplates = async () => {
    setLoading(true);
    try {
      const data = await db.getAllPromptTemplates();
      setTemplates(data || []);
    } catch (err) {
      console.error('Error loading templates:', err);
      setMessage({ type: 'error', text: 'Failed to load templates' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadTemplates();
  }, []);

  const toggleExpanded = (id) => {
    setExpandedTemplates(prev => ({
      ...prev,
      [id]: !prev[id]
    }));
  };

  const handleEditClick = (template) => {
    setEditingTemplate({ ...template });
    setExpandedTemplates(prev => ({ ...prev, [template.id]: true }));
  };

  const handleCancelEdit = () => {
    setEditingTemplate(null);
  };

  const handleSaveEdit = async () => {
    if (!editingTemplate) return;

    setSaving(true);
    setMessage(null);

    try {
      const success = await db.updatePromptTemplate(
        editingTemplate.id,
        editingTemplate.name,
        editingTemplate.description,
        editingTemplate.template
      );

      if (success) {
        setMessage({ type: 'success', text: 'Template updated successfully' });
        setEditingTemplate(null);
        await loadTemplates();
      } else {
        setMessage({ type: 'error', text: 'Failed to update template' });
      }
    } catch (err) {
      console.error('Error updating template:', err);
      setMessage({ type: 'error', text: err.message || 'Failed to update template' });
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (template) => {
    if (!confirm(`Are you sure you want to delete "${template.name}"? This cannot be undone.`)) {
      return;
    }

    setSaving(true);
    setMessage(null);

    try {
      const success = await db.deletePromptTemplate(template.id);
      if (success) {
        setMessage({ type: 'success', text: 'Template deleted' });
        await loadTemplates();
      } else {
        setMessage({ type: 'error', text: 'Failed to delete template' });
      }
    } catch (err) {
      console.error('Error deleting template:', err);
      setMessage({ type: 'error', text: err.message || 'Failed to delete template' });
    } finally {
      setSaving(false);
    }
  };

  const handleCreateTemplate = async () => {
    if (!newTemplate.name || !newTemplate.template) {
      setMessage({ type: 'error', text: 'Name and template content are required' });
      return;
    }

    setSaving(true);
    setMessage(null);

    try {
      const id = await db.createPromptTemplate(
        newTemplate.name,
        newTemplate.description,
        newTemplate.template
      );

      if (id) {
        setMessage({ type: 'success', text: 'Template created successfully' });
        setNewTemplate({ name: '', description: '', template: '' });
        setIsCreating(false);
        await loadTemplates();
      } else {
        setMessage({ type: 'error', text: 'Failed to create template' });
      }
    } catch (err) {
      console.error('Error creating template:', err);
      setMessage({ type: 'error', text: err.message || 'Failed to create template' });
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <Loader2 className="w-8 h-8 motion-safe:animate-spin text-chalk" />
      </div>
    );
  }

  return (
    <div className="space-y-8 max-w-4xl mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="type-title text-2xl text-chalk">Prompt Templates</h2>
          <p className="text-ash mt-1">
            Manage AI prompt templates used for workout generation.
          </p>
        </div>
        {!isCreating && (
          <button
            onClick={() => setIsCreating(true)}
            className="flex items-center gap-2 px-6 py-2.5 bg-raise-2 hover:bg-raise-2 text-chalk rounded-control text-sm font-bold border border-line hover:border-edge transition-all"
          >
            <Plus className="w-4 h-4" />
            New Template
          </button>
        )}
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

      {/* Create New Template */}
      {isCreating && (
        <div className="bg-raise rounded-control p-8 border border-line animate-in fade-in zoom-in-95 duration-200">
          <div className="flex items-center justify-between mb-8">
            <h3 className="text-lg font-semibold text-chalk">Create New Template</h3>
            <button
              onClick={() => {
                setIsCreating(false);
                setNewTemplate({ name: '', description: '', template: '' });
              }}
              className="p-2 hover:bg-raise-2 rounded-control transition-colors text-ash hover:text-chalk"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div>
                <label className="text-xs font-semibold text-ash block mb-2">Name</label>
                <input
                  type="text"
                  value={newTemplate.name}
                  onChange={(e) => setNewTemplate(prev => ({ ...prev, name: e.target.value }))}
                  placeholder="e.g., weekly_workout_generator"
                  className="w-full px-4 py-3 bg-ground rounded-control border border-line focus:outline-none focus:ring-2 focus:ring-chalk focus:border-edge transition-all text-sm"
                />
              </div>

              <div>
                <label className="text-xs font-semibold text-ash block mb-2">Description</label>
                <input
                  type="text"
                  value={newTemplate.description}
                  onChange={(e) => setNewTemplate(prev => ({ ...prev, description: e.target.value }))}
                  placeholder="Brief description of function"
                  className="w-full px-4 py-3 bg-ground rounded-control border border-line focus:outline-none focus:ring-2 focus:ring-chalk focus:border-edge transition-all text-sm"
                />
              </div>
            </div>

            <div>
              <label className="text-xs font-semibold text-ash block mb-2">Template Content</label>
              <textarea
                value={newTemplate.template}
                onChange={(e) => setNewTemplate(prev => ({ ...prev, template: e.target.value }))}
                placeholder="Enter your prompt template here..."
                className="w-full h-48 px-4 py-3 bg-ground rounded-control border border-line focus:outline-none focus:ring-2 focus:ring-chalk focus:border-edge transition-all text-sm font-mono resize-none leading-relaxed"
              />
            </div>

            <button
              onClick={handleCreateTemplate}
              disabled={saving || !newTemplate.name || !newTemplate.template}
              className="w-full py-3.5 bg-chalk text-ground rounded-control text-sm font-bold transition-all disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
            >
              {saving ? (
                <>
                  <Loader2 className="w-4 h-4 motion-safe:animate-spin" />
                  Creating Template...
                </>
              ) : (
                <>
                  <Save className="w-4 h-4" />
                  Create Template
                </>
              )}
            </button>
          </div>
        </div>
      )}

      {/* Templates List */}
      <div className="space-y-4">
        {templates.length === 0 ? (
          <div className="text-center text-ash py-12 bg-raise border border-line rounded-control flex flex-col items-center justify-center">
            <div className="p-4 bg-raise-2 rounded-full mb-4">
              <FileText className="w-8 h-8 text-ash" />
            </div>
            <p className="font-medium">No templates found</p>
            <p className="text-sm mt-1">Create your first prompt template to get started</p>
          </div>
        ) : (
          templates.map(template => (
            <div
              key={template.id}
              className="bg-raise rounded-control border border-line overflow-hidden transition-all duration-300 hover:bg-raise-2 hover:border-line group"
            >
              {/* Template Header */}
              <div
                className="flex items-center justify-between p-5 cursor-pointer"
                onClick={() => toggleExpanded(template.id)}
              >
                <div className="flex items-center gap-4">
                  <div className={`p-2 rounded-lg transition-colors ${expandedTemplates[template.id]
                      ? 'bg-chalk text-ground'
                      : 'bg-raise-2 text-ash group-hover:bg-raise-2 group-hover:text-chalk'
                    }`}>
                    {expandedTemplates[template.id] ? (
                      <ChevronDown className="w-5 h-5" />
                    ) : (
                      <ChevronRight className="w-5 h-5" />
                    )}
                  </div>

                  <div>
                    <h4 className="font-semibold text-chalk group-hover:text-chalk transition-colors">{template.name}</h4>
                    <p className="text-xs text-ash mt-0.5">{template.description || 'No description'}</p>
                  </div>
                </div>

                <div className="flex items-center gap-2 opacity-0 group-hover:opacity-100 transition-opacity" onClick={(e) => e.stopPropagation()}>
                  <button
                    onClick={() => handleEditClick(template)}
                    disabled={saving}
                    className="p-2 hover:bg-raise-2 rounded-lg transition-colors text-ash hover:text-chalk"
                  >
                    <Edit3 className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => handleDelete(template)}
                    disabled={saving}
                    className="p-2 hover:bg-raise-2 rounded-lg transition-colors text-ash hover:text-stop"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Expanded Content */}
              {expandedTemplates[template.id] && (
                <div className="border-t border-line p-6 bg-ground animate-in slide-in-from-top-1 duration-200">
                  {editingTemplate?.id === template.id ? (
                    // Edit Mode
                    <div className="space-y-6">
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                        <div>
                          <label className="text-xs font-semibold text-ash block mb-2">Name</label>
                          <input
                            type="text"
                            value={editingTemplate.name}
                            onChange={(e) => setEditingTemplate(prev => ({ ...prev, name: e.target.value }))}
                            className="w-full px-4 py-3 bg-ground rounded-control border border-line focus:outline-none focus:ring-2 focus:ring-chalk focus:border-edge transition-all text-sm"
                          />
                        </div>

                        <div>
                          <label className="text-xs font-semibold text-ash block mb-2">Description</label>
                          <input
                            type="text"
                            value={editingTemplate.description || ''}
                            onChange={(e) => setEditingTemplate(prev => ({ ...prev, description: e.target.value }))}
                            className="w-full px-4 py-3 bg-ground rounded-control border border-line focus:outline-none focus:ring-2 focus:ring-chalk focus:border-edge transition-all text-sm"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="text-xs font-semibold text-ash block mb-2">Template Content</label>
                        <textarea
                          value={editingTemplate.template}
                          onChange={(e) => setEditingTemplate(prev => ({ ...prev, template: e.target.value }))}
                          className="w-full h-64 px-4 py-3 bg-ground rounded-control border border-line focus:outline-none focus:ring-2 focus:ring-chalk focus:border-edge transition-all text-sm font-mono resize-none leading-relaxed"
                        />
                      </div>

                      <div className="flex gap-4">
                        <button
                          onClick={handleCancelEdit}
                          disabled={saving}
                          className="flex-1 py-3 bg-raise-2 text-chalk rounded-control text-sm font-medium hover:bg-raise-2 transition-colors border border-line"
                        >
                          Cancel
                        </button>
                        <button
                          onClick={handleSaveEdit}
                          disabled={saving}
                          className="flex-1 py-3 bg-chalk text-ground rounded-control text-sm font-bold transition-all disabled:opacity-50 flex items-center justify-center gap-2"
                        >
                          {saving ? (
                            <>
                              <Loader2 className="w-4 h-4 motion-safe:animate-spin" />
                              Saving...
                            </>
                          ) : (
                            <>
                              <Save className="w-4 h-4" />
                              Save Changes
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                  ) : (
                    // View Mode
                    <div>
                      <div className="text-xs text-ash mb-3 font-mono">
                        Last Updated: {new Date(template.updated_at).toLocaleDateString()}
                      </div>
                      <pre className="bg-ground rounded-control p-6 text-xs font-mono text-chalk overflow-x-auto border border-line leading-relaxed">
                        {template.template}
                      </pre>
                    </div>
                  )}
                </div>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
};

export default AdminPromptEditor;
