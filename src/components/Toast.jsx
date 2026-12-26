import { useState, useEffect, createContext, useContext, useCallback } from 'react';
import { X, Check, AlertCircle, AlertTriangle } from 'lucide-react';
import IconButton from './ui/IconButton';

// Toast Context
const ToastContext = createContext(null);

/**
 * Hook to access toast notifications
 * @returns {Object} Toast methods: success, error, warning, info
 */
export function useToast() {
  const context = useContext(ToastContext);
  if (!context) {
    throw new Error('useToast must be used within a ToastProvider');
  }
  return context;
}

/**
 * Toast Provider Component - Wrap your app with this to enable toasts
 */
export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);

  const removeToast = useCallback((id) => {
    setToasts(prev => prev.filter(t => t.id !== id));
  }, []);

  const addToast = useCallback((toast) => {
    const id = Date.now() + Math.random();
    setToasts(prev => [...prev, { id, ...toast }]);

    // Auto-dismiss after duration (default 5s, errors stay longer)
    const duration = toast.duration || (toast.type === 'error' ? 8000 : 5000);
    setTimeout(() => {
      removeToast(id);
    }, duration);

    return id;
  }, [removeToast]);

  // Convenience methods
  const toast = {
    success: useCallback((message, options = {}) =>
      addToast({ type: 'success', message, ...options }), [addToast]),
    error: useCallback((message, options = {}) =>
      addToast({ type: 'error', message, ...options }), [addToast]),
    warning: useCallback((message, options = {}) =>
      addToast({ type: 'warning', message, ...options }), [addToast]),
    info: useCallback((message, options = {}) =>
      addToast({ type: 'info', message, ...options }), [addToast]),
  };

  return (
    <ToastContext.Provider value={toast}>
      {children}
      <ToastContainer toasts={toasts} onDismiss={removeToast} />
    </ToastContext.Provider>
  );
}

/**
 * Toast Container - Displays all active toasts
 */
function ToastContainer({ toasts, onDismiss }) {
  if (toasts.length === 0) return null;

  return (
    // High enough to clear the tab bar and the rest timer docked on it.
    <div className="fixed bottom-[calc(var(--tabbar-h)+5rem)] left-0 right-0 z-[100] flex flex-col items-center gap-2 px-4 pointer-events-none">
      {toasts.map(toast => (
        <ToastItem key={toast.id} toast={toast} onDismiss={() => onDismiss(toast.id)} />
      ))}
    </div>
  );
}

// An icon only where the message is a state; plain information is just the words.
const STATES = {
  success: { icon: Check, color: 'text-chalk' },
  error: { icon: AlertCircle, color: 'text-stop' },
  warning: { icon: AlertTriangle, color: 'text-warn' },
};

/**
 * Individual Toast Item
 */
function ToastItem({ toast, onDismiss }) {
  const [isExiting, setIsExiting] = useState(false);
  const [isEntering, setIsEntering] = useState(true);

  useEffect(() => {
    // Trigger enter animation
    const enterTimer = setTimeout(() => setIsEntering(false), 50);
    return () => clearTimeout(enterTimer);
  }, []);

  const handleDismiss = () => {
    setIsExiting(true);
    setTimeout(onDismiss, 200);
  };

  const state = STATES[toast.type];
  const Icon = state?.icon;

  return (
    <div
      role={toast.type === 'error' ? 'alert' : 'status'}
      className={`pointer-events-auto max-w-md w-full bg-raise-2 border border-line rounded-control pl-4 pr-1 py-1 flex items-center gap-3 transition-all duration-200 ease-out motion-reduce:transition-none ${
        isExiting || isEntering ? 'opacity-0 translate-y-2' : 'opacity-100 translate-y-0'
      }`}
    >
      {Icon && <Icon aria-hidden="true" className={`w-5 h-5 shrink-0 ${state.color}`} />}
      <p className="flex-1 py-2 text-sm font-medium text-chalk">{toast.message}</p>
      <IconButton label="Dismiss notification" onClick={handleDismiss}>
        <X aria-hidden="true" className="w-4 h-4" />
      </IconButton>
    </div>
  );
}
