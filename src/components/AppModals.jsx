import { supabase, db } from '../lib/supabase';
import ProgramBuilderHost from './Program/ProgramBuilderHost';
import { lazyWithBoundary } from './lazyWithBoundary';

// Modals render null while closed, so mount-on-open + lazy keeps them out of
// the entry chunk without changing close behavior. Each loads once, on demand.
const AgentChatPanel = lazyWithBoundary(() => import('./AgentChat/AgentChatPanel'), 'Coach Board');
const ChadPanel = lazyWithBoundary(() => import('./Chad/ChadPanel'), 'Chad');
const SettingsModal = lazyWithBoundary(() => import('./Modals/SettingsModal'), 'Settings');
const EquipmentModal = lazyWithBoundary(() => import('./Modals/EquipmentModal'), 'Add equipment');
const AddLiftModal = lazyWithBoundary(() => import('./Maxes/AddLiftModal'), 'Add a lift');
const ProfileArea = lazyWithBoundary(() => import('./Profile/ProfileArea'), 'Profile');
const AdminArea = lazyWithBoundary(() => import('./admin/AdminArea'), 'Admin');

/**
 * Aggregated mount point for every app-level modal / overlay so the root
 * component stays focused on state wiring. Each prop bundle maps to one
 * modal; pass `null`/falsy `isOpen` to suppress.
 */
export default function AppModals({
  agentChat,          // hook-returned object from useAgentChat
  chad,               // hook-returned object from useChadChat
  settings,           // { isOpen, onClose, ...settingsProps }
  equipment,          // { isOpen, name, onNameChange, onAdd, onClose }
  programBuilder,     // { entry, onClose, ...the lifter's program data } for ProgramBuilderHost
  addLift,            // { isOpen, name, weight, onNameChange, onWeightChange, onAdd, onClose }
  admin,              // { isOpen, onClose }
  profile,            // profileArea props (or null)
}) {
  return (
    <>
      {agentChat.showPanel && (
        <AgentChatPanel
          isOpen
          messages={agentChat.messages}
          loading={agentChat.loading}
          input={agentChat.input}
          sending={agentChat.sending}
          chatEndRef={agentChat.chatEndRef}
          onClose={agentChat.close}
          onInputChange={agentChat.setInput}
          onSend={agentChat.send}
          onDelete={agentChat.remove}
        />
      )}

      {chad.isOpen && (
        <ChadPanel
          messages={chad.messages}
          pending={chad.pending}
          loading={chad.loading}
          onClose={chad.close}
          onSend={chad.send}
          onDecide={chad.decide}
          onReset={chad.reset}
        />
      )}

      {settings.isOpen && (
        <SettingsModal supabase={supabase} {...settings} />
      )}

      {equipment.isOpen && (
        <EquipmentModal
          isOpen
          equipmentName={equipment.name}
          onNameChange={equipment.onNameChange}
          onAdd={equipment.onAdd}
          onClose={equipment.onClose}
        />
      )}

      {/* Renders nothing until an entry point sets `entry`; it has its own lazy chunk and loading state. */}
      <ProgramBuilderHost {...programBuilder} />

      {addLift.isOpen && (
        <AddLiftModal
          isOpen
          liftName={addLift.name}
          liftWeight={addLift.weight}
          onLiftNameChange={addLift.onNameChange}
          onLiftWeightChange={addLift.onWeightChange}
          onAdd={addLift.onAdd}
          onClose={addLift.onClose}
        />
      )}

      {admin.isOpen && (
        <AdminArea onClose={admin.onClose} db={db} />
      )}

      {profile && (
        <ProfileArea {...profile} />
      )}
    </>
  );
}
