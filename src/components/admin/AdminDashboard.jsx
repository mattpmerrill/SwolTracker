import { useState, useEffect } from 'react';
import { Users, Dumbbell, Zap, DollarSign, Activity, TrendingUp, Loader2, RefreshCw, X, Mail, CheckCircle, Clock } from 'lucide-react';

const StatCard = ({ icon: Icon, label, value, subValue, color, trend, onClick, clickable }) => (
  <div
    onClick={onClick}
    className={`bg-raise rounded-control p-6 border border-line transition-all duration-300 group ${clickable ? 'hover:bg-raise-2 hover:border-line cursor-pointer' : ''}`}
  >
    <div className="flex items-center gap-4 mb-4">
      <div className={`p-3 rounded-control ${color} ring-1 ring-ground/80`}>
        <Icon className="w-6 h-6" />
      </div>
      <span className="text-sm font-medium text-ash group-hover:text-chalk transition-colors">{label}</span>
      {clickable && (
        <span className="ml-auto text-xs text-ash group-hover:text-ash transition-colors">Click to view</span>
      )}
    </div>
    <div className="flex items-end justify-between">
      <div>
        <p className="text-3xl font-bold text-chalk">{value}</p>
        {subValue && (
          <p className="text-xs text-ash mt-1 font-medium">{subValue}</p>
        )}
      </div>
      {trend && (
        <div className={`flex items-center gap-1.5 text-xs px-2 py-1 rounded-full font-medium ${trend > 0
          ? 'text-chalk'
          : 'text-ash'
          }`}>
          <TrendingUp className="w-3.5 h-3.5" />
          <span>+{trend}</span>
        </div>
      )}
    </div>
  </div>
);

const AdminDashboard = ({ db }) => {
  const [stats, setStats] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [showUsersModal, setShowUsersModal] = useState(false);
  const [users, setUsers] = useState([]);
  const [loadingUsers, setLoadingUsers] = useState(false);

  const loadStats = async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await db.getAdminDashboardStats();
      if (data) {
        setStats(data);
      } else {
        setError('Failed to load stats. Make sure you have admin access.');
      }
    } catch (err) {
      console.error('Error loading admin stats:', err);
      setError(err.message || 'Failed to load stats');
    } finally {
      setLoading(false);
    }
  };

  const loadUsers = async () => {
    setLoadingUsers(true);
    try {
      const data = await db.getAllUsers();
      setUsers(data || []);
    } catch (err) {
      console.error('Error loading users:', err);
    } finally {
      setLoadingUsers(false);
    }
  };

  const openUsersModal = () => {
    setShowUsersModal(true);
    if (users.length === 0) {
      loadUsers();
    }
  };

  useEffect(() => {
    loadStats();
  }, []);

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <Loader2 className="w-8 h-8 motion-safe:animate-spin text-chalk" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="bg-raise-2 border border-stop rounded-control p-8 text-center">
        <p className="text-stop mb-6">{error}</p>
        <button
          onClick={loadStats}
          className="px-6 py-2.5 bg-raise-2 text-stop rounded-control hover:bg-raise-2 transition-all font-medium"
        >
          Try Again
        </button>
      </div>
    );
  }

  if (!stats) {
    return (
      <div className="text-center text-ash py-12">
        No stats available
      </div>
    );
  }

  const formatCost = (cost) => {
    if (cost === 0) return '$0.00';
    if (cost < 0.01) return '<$0.01';
    return `$${cost.toFixed(2)}`;
  };

  const formatNumber = (num) => {
    if (num >= 1000000) return `${(num / 1000000).toFixed(1)}M`;
    if (num >= 1000) return `${(num / 1000).toFixed(1)}K`;
    return num.toString();
  };

  return (
    <div className="space-y-8 max-w-7xl mx-auto">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-chalk">Dashboard Overview</h2>
          <p className="text-ash text-sm mt-1">Platform activity and performance metrics</p>
        </div>
        <button
          onClick={loadStats}
          className="flex items-center gap-2 px-4 py-2 text-sm font-medium text-ash hover:text-chalk bg-raise-2 hover:bg-raise-2 rounded-control transition-all border border-line hover:border-line"
        >
          <RefreshCw className="w-4 h-4" />
          Refresh
        </button>
      </div>

      {/* Stats Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        <StatCard
          icon={Users}
          label="Total Users"
          value={stats.total_users}
          subValue={`${stats.onboarding_completed_count} completed onboarding`}
          color="bg-raise-2 text-chalk"
          trend={stats.users_last_7_days}
          clickable={true}
          onClick={openUsersModal}
        />

        <StatCard
          icon={Dumbbell}
          label="AI Workouts Generated"
          value={stats.total_ai_workouts}
          subValue={`${stats.ai_workouts_last_30_days} in last 30 days`}
          color="bg-raise-2 text-chalk"
          trend={stats.ai_workouts_last_7_days}
        />

        <StatCard
          icon={Zap}
          label="API Calls"
          value={stats.api_calls_total}
          subValue={`${stats.api_success_rate}% success rate`}
          color="bg-raise-2 text-chalk"
          trend={stats.api_calls_last_7_days}
        />

        <StatCard
          icon={Activity}
          label="Total Tokens Used"
          value={formatNumber(stats.total_tokens_used)}
          subValue={`${formatNumber(stats.tokens_last_30_days)} in last 30 days`}
          color="bg-raise-2 text-chalk"
        />

        <StatCard
          icon={DollarSign}
          label="Estimated Cost"
          value={formatCost(stats.estimated_cost_total)}
          subValue={`${formatCost(stats.estimated_cost_last_30_days)} in last 30 days`}
          color="bg-raise-2 text-chalk"
        />
      </div>

      {/* Additional Info */}
      <div className="bg-raise rounded-control p-6 border border-line">
        <h3 className="font-semibold text-chalk mb-6 flex items-center gap-2">
          <Activity className="w-5 h-5 text-ash" />
          Recent Activity
        </h3>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-8">
          <div className="space-y-1">
            <p className="text-ash text-xs font-medium">New Users (7d)</p>
            <p className="text-2xl font-bold text-chalk">{stats.users_last_7_days}</p>
          </div>
          <div className="space-y-1">
            <p className="text-ash text-xs font-medium">New Users (30d)</p>
            <p className="text-2xl font-bold text-chalk">{stats.users_last_30_days}</p>
          </div>
          <div className="space-y-1">
            <p className="text-ash text-xs font-medium">API Calls (7d)</p>
            <p className="text-2xl font-bold text-chalk">{stats.api_calls_last_7_days}</p>
          </div>
          <div className="space-y-1">
            <p className="text-ash text-xs font-medium">Cost (7d)</p>
            <p className="text-2xl font-bold text-chalk">{formatCost(stats.estimated_cost_last_7_days)}</p>
          </div>
        </div>
      </div>

      {/* Users Modal */}
      {showUsersModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          {/* Backdrop */}
          <div
            className="absolute inset-0 bg-ground/80"
            onClick={() => setShowUsersModal(false)}
          />

          {/* Modal */}
          <div className="relative w-full max-w-2xl max-h-[80vh] bg-raise border border-line rounded-control overflow-hidden flex flex-col">
            {/* Header */}
            <div className="flex items-center justify-between p-6 border-b border-line">
              <div className="flex items-center gap-3">
                <div className="p-2 rounded-control bg-raise-2 text-chalk">
                  <Users className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-lg font-bold text-chalk">All Users</h3>
                  <p className="text-sm text-ash">{users.length} total users</p>
                </div>
              </div>
              <button
                onClick={() => setShowUsersModal(false)}
                className="p-2 text-ash hover:text-chalk hover:bg-raise-2 rounded-control transition-all"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto p-6">
              {loadingUsers ? (
                <div className="flex items-center justify-center h-32">
                  <Loader2 className="w-8 h-8 motion-safe:animate-spin text-chalk" />
                </div>
              ) : users.length === 0 ? (
                <div className="text-center text-ash py-8">No users found</div>
              ) : (
                <div className="space-y-3">
                  {users.map((user) => (
                    <div
                      key={user.user_id}
                      className="flex items-center gap-4 p-4 bg-raise-2 rounded-control border border-line hover:border-line transition-all"
                    >
                      {/* Avatar */}
                      <div className="flex-shrink-0">
                        {user.avatar_url ? (
                          <img
                            src={user.avatar_url}
                            alt={user.display_name}
                            className="w-10 h-10 rounded-full object-cover"
                          />
                        ) : (
                          <div className="w-10 h-10 rounded-full bg-raise-2 flex items-center justify-center text-chalk font-bold text-sm">
                            {(user.display_name || user.email || '?')[0].toUpperCase()}
                          </div>
                        )}
                      </div>

                      {/* Info */}
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <p className="font-medium text-chalk truncate">
                            {user.display_name || 'Unnamed'}
                          </p>
                          {user.onboarding_completed ? (
                            <CheckCircle className="w-4 h-4 text-chalk flex-shrink-0" />
                          ) : (
                            <Clock className="w-4 h-4 text-warn flex-shrink-0" />
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 text-sm text-ash">
                          <Mail className="w-3.5 h-3.5" />
                          <span className="truncate">{user.email}</span>
                        </div>
                      </div>

                      {/* Date */}
                      <div className="flex-shrink-0 text-right">
                        <p className="text-xs text-ash">
                          Joined {new Date(user.created_at).toLocaleDateString()}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default AdminDashboard;
