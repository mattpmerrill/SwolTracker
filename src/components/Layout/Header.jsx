import { MessageSquare, Settings } from 'lucide-react';
import ChadMark from '../Chad/ChadMark';
import AvatarDisplay from '../Profile/AvatarDisplay';
import BarbellMark from '../ui/BarbellMark';
import IconButton from '../ui/IconButton';

// From 1024px the same element is the left rail: mark on top, these as labelled rows below.
const RAIL_ROW = 'lg:w-full lg:justify-start lg:gap-3 lg:px-3';
const RAIL_LABEL = 'hidden lg:inline text-sm font-medium';

/**
 * App frame: mark and wordmark, Chad (the AI coach), the Coach Board, settings, profile.
 */
export default function Header({
  user,
  onSettingsClick,
  onProfileClick,
  showCoach = false,
  coachUnread = false,
  onCoachClick,
  onChadClick,
}) {
  return (
    <header className="sticky top-0 z-40 safe-pad-top bg-ground lg:fixed lg:inset-y-0 lg:left-0 lg:w-56 lg:border-r lg:border-line">
      <div className="h-14 pl-5 pr-3 flex items-center lg:h-full lg:flex-col lg:items-stretch lg:gap-1 lg:px-3 lg:py-3">
        <h1 className="mr-auto lg:mr-0 lg:mb-auto flex items-center gap-2.5 text-base font-extrabold tracking-tight lg:h-11 lg:px-3">
          <BarbellMark />
          {/* Four controls leave no room for the name on a phone narrower than 360px; the mark stays. */}
          <span className="font-stretch-expanded max-[359px]:sr-only">SwolTracker</span>
        </h1>
        <IconButton label="Ask Chad, your AI coach" onClick={onChadClick} className={RAIL_ROW}>
          <span className="lg:w-6 lg:flex lg:justify-center">
            <ChadMark className="w-6 h-6" />
          </span>
          <span aria-hidden="true" className={RAIL_LABEL}>Ask Chad</span>
        </IconButton>
        {showCoach && (
          <IconButton
            label={coachUnread ? 'Open Coach Board (unread)' : 'Open Coach Board'}
            onClick={onCoachClick}
            className={RAIL_ROW}
          >
            <span className="relative lg:w-6 lg:flex lg:justify-center">
              <MessageSquare aria-hidden="true" className="w-5 h-5" />
              {coachUnread && (
                <span className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-ember border-2 border-ground" />
              )}
            </span>
            <span aria-hidden="true" className={RAIL_LABEL}>Coach Board</span>
          </IconButton>
        )}
        <IconButton label="Settings" onClick={onSettingsClick} className={RAIL_ROW}>
          <span className="lg:w-6 lg:flex lg:justify-center">
            <Settings aria-hidden="true" className="w-5 h-5" />
          </span>
          <span aria-hidden="true" className={RAIL_LABEL}>Settings</span>
        </IconButton>
        <IconButton label="Profile" onClick={onProfileClick} className={RAIL_ROW}>
          <AvatarDisplay user={user} size="sm" className="lg:w-6 lg:h-6" />
          <span aria-hidden="true" className={RAIL_LABEL}>Profile</span>
        </IconButton>
      </div>
    </header>
  );
}
