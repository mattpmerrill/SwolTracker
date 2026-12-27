import AvatarDisplay from '../Profile/AvatarDisplay';

/** A person in any list on the Buddies screen: avatar, name, an optional second line, and the row's action. */
export default function PersonRow({ avatarUser, name, detail, size = 'md', children }) {
  return (
    <li className="flex items-center gap-3 min-h-18 py-2.5 border-b border-line">
      <AvatarDisplay user={avatarUser} size={size} className="shrink-0" />
      <div className="min-w-0 flex-1">
        <p className="font-semibold leading-snug break-words">{name}</p>
        {detail && <p className="text-sm text-ash truncate">{detail}</p>}
      </div>
      {children}
    </li>
  );
}
