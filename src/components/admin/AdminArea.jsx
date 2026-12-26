import { useState } from 'react';
import { X, LayoutDashboard, Key, FileText, ArrowLeft, AlertCircle, Dumbbell } from 'lucide-react';
import AdminDashboard from './AdminDashboard';
import AdminApiSettings from './AdminApiSettings';
import AdminPromptEditor from './AdminPromptEditor';
import AdminErrorLogs from './AdminErrorLogs';
import AdminChadUsage from './AdminChadUsage';

const AdminArea = ({ onClose, db }) => {
  const [activeSection, setActiveSection] = useState('dashboard');

  const tabs = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { id: 'api', label: 'API Settings', icon: Key },
    { id: 'prompts', label: 'Prompts', icon: FileText },
    { id: 'errors', label: 'Error Logs', icon: AlertCircle },
    { id: 'chad', label: 'Chad', icon: Dumbbell },
  ];

  return (
    <div className="fixed inset-0 z-50 bg-ground flex flex-col text-chalk safe-pad-top safe-pad-bottom">
      {/* Header */}
      <div className="relative z-10 flex items-center justify-between p-4 border-b border-line bg-ground">
        <div className="flex items-center gap-3">
          <button
            onClick={onClose}
            aria-label="Back to the app"
            className="min-w-11 min-h-11 inline-flex items-center justify-center p-2 hover:bg-raise-2 rounded-control transition-colors text-ash hover:text-chalk"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <h1 className="type-title text-xl text-chalk">Admin Area</h1>
        </div>
        <button
          onClick={onClose}
          aria-label="Close admin area"
          className="min-w-11 min-h-11 inline-flex items-center justify-center p-2 hover:bg-raise-2 rounded-control transition-colors text-ash hover:text-chalk"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Tab Navigation */}
      <div className="relative z-10 flex border-b border-line px-4 sm:px-6 gap-5 bg-raise overflow-x-auto">
        {tabs.map(tab => (
          <button
            key={tab.id}
            onClick={() => setActiveSection(tab.id)}
            className={`flex items-center gap-2 py-4 text-sm font-medium transition-all relative shrink-0
              ${activeSection === tab.id
                ? 'text-chalk'
                : 'text-ash hover:text-chalk'
              }`}
          >
            <tab.icon aria-hidden="true" className="w-4 h-4" />
            {tab.label}
            {activeSection === tab.id && (
              <div className="absolute bottom-0 left-0 right-0 h-0.5 bg-ember" />
            )}
          </button>
        ))}
      </div>

      {/* Content */}
      <div className="flex-1 overflow-auto p-4 sm:p-6 relative z-10">
        {activeSection === 'dashboard' && <AdminDashboard db={db} />}
        {activeSection === 'api' && <AdminApiSettings db={db} />}
        {activeSection === 'prompts' && <AdminPromptEditor db={db} />}
        {activeSection === 'errors' && <AdminErrorLogs db={db} />}
        {activeSection === 'chad' && <AdminChadUsage db={db} />}
      </div>
    </div>
  );
};

export default AdminArea;
