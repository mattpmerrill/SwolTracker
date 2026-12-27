import { avatarView } from '../../utils/avatar';

const SIZES = {
  xs: 'w-6 h-6 text-xs',
  sm: 'w-8 h-8 text-xs',
  md: 'w-11 h-11 text-sm',
  lg: 'w-16 h-16 text-xl',
  xl: 'w-20 h-20 text-2xl',
  '2xl': 'w-24 h-24 text-3xl',
};

/** A person as a circle: photo, their saved emoji, or initials. */
const AvatarDisplay = ({
  user,
  size = 'md',
  className = '',
  showBorder = false
}) => {
  const view = avatarView(user);
  const shared = `${SIZES[size]} shrink-0 rounded-full ${showBorder ? 'ring-2 ring-edge' : ''} ${className}`;

  if (view.kind === 'photo') {
    return <img src={view.src} alt={view.name || 'User'} className={`${shared} object-cover`} />;
  }

  return (
    <div
      role="img"
      aria-label={view.name || 'User'}
      className={`${shared} bg-raise-2 text-chalk font-bold flex items-center justify-center leading-none`}
    >
      {view.text}
    </div>
  );
};

export default AvatarDisplay;
