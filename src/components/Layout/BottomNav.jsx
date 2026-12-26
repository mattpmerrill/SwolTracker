import { Dumbbell, Scale, TrendingUp, Users } from 'lucide-react';
import { FOCUS_RING } from '../ui/styles';

const TABS = [
  { id: 'workout', icon: Dumbbell, label: 'Workout' },
  { id: 'maxes', icon: Scale, label: 'Maxes' },
  { id: 'buddies', icon: Users, label: 'Buddies' },
  { id: 'progress', icon: TrendingUp, label: 'Progress' },
];

/**
 * The four tabs: a bottom bar below 1024px, rows in the left rail above it.
 */
export default function BottomNav({
  activeTab,
  onTabChange,
  user,
}) {
  return (
    <nav
      aria-label="Main"
      className="fixed bottom-0 left-0 right-0 z-40 h-(--tabbar-h) safe-pad-bottom bg-ground border-t border-line lg:top-[calc(4rem+env(safe-area-inset-top,0px))] lg:bottom-auto lg:right-auto lg:w-56 lg:h-auto lg:border-0 lg:bg-transparent lg:px-3 lg:pt-3"
    >
      <div className="h-full max-w-lg mx-auto grid grid-cols-4 lg:flex lg:flex-col lg:gap-1">
        {TABS.map(tab => {
          let notificationCount = 0;
          if (tab.id === 'buddies' && user) {
            const pendingRequests = user.receivedRequests?.length || 0;
            const acceptedNotifs = user.acceptedNotifications?.length || 0;
            notificationCount = pendingRequests + acceptedNotifs;
          }
          const active = activeTab === tab.id;

          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onTabChange(tab.id)}
              aria-current={active ? 'page' : undefined}
              className={`relative flex flex-col items-center justify-center gap-1 rounded-control text-xs transition-colors lg:flex-row lg:justify-start lg:gap-3 lg:h-11 lg:px-3 lg:text-sm ${FOCUS_RING} focus-visible:-outline-offset-2 ${
                active ? 'text-chalk font-semibold lg:bg-raise' : 'text-ash font-medium hover:text-chalk'
              }`}
            >
              {active && (
                <span aria-hidden="true" className="absolute -top-px w-8 h-0.5 bg-ember lg:top-3 lg:left-0 lg:w-0.5 lg:h-5" />
              )}
              <span className="relative lg:w-6 lg:flex lg:justify-center">
                <tab.icon aria-hidden="true" className="w-6 h-6 lg:w-5 lg:h-5" />
                {notificationCount > 0 && (
                  <span aria-hidden="true" className="absolute -top-1.5 -right-2.5 min-w-4 h-4 px-1 rounded-full bg-ember text-ember-ink text-xs leading-4 font-bold text-center">
                    {notificationCount}
                  </span>
                )}
              </span>
              <span>{tab.label}</span>
              {notificationCount > 0 && <span className="sr-only">, {notificationCount} new</span>}
            </button>
          );
        })}
      </div>
    </nav>
  );
}
