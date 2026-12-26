import { Dumbbell, Heart, Flame, Scale, Wind } from 'lucide-react';

/**
 * Shared option lists for agent-native + simple onboarding.
 * Shared by SimpleOnboarding (manual path).
 */

export const FITNESS_GOALS = [
  { id: 'strength', label: 'Strength', icon: Dumbbell, color: 'orange' },
  { id: 'cardio', label: 'Cardio', icon: Heart, color: 'red' },
  { id: 'fat_burn', label: 'Fat Burn', icon: Flame, color: 'yellow' },
  { id: 'weight_loss', label: 'Weight Loss', icon: Scale, color: 'green' },
  { id: 'flexibility', label: 'Flexibility', icon: Wind, color: 'purple' },
];

export const DAYS_OF_WEEK = [
  { id: 'Monday', label: 'Mon' },
  { id: 'Tuesday', label: 'Tue' },
  { id: 'Wednesday', label: 'Wed' },
  { id: 'Thursday', label: 'Thu' },
  { id: 'Friday', label: 'Fri' },
  { id: 'Saturday', label: 'Sat' },
  { id: 'Sunday', label: 'Sun' },
];

export const DURATIONS = [
  { id: '15 min', label: '15 min', desc: 'Quick & Intense' },
  { id: '30 min', label: '30 min', desc: 'Short & Effective' },
  { id: '45 min', label: '45 min', desc: 'Balanced Session' },
  { id: '1 hour', label: '1 hour', desc: 'Full Workout' },
  { id: '1+ hour', label: '1+ hour', desc: 'Extended Training' },
];

export const EQUIPMENT = [
  { id: 'Barbell', label: 'Barbell' },
  { id: 'Dumbbells', label: 'Dumbbells' },
  { id: 'Bumper Plates', label: 'Bumper Plates' },
  { id: 'Bench', label: 'Bench' },
  { id: 'Squat Rack', label: 'Squat Rack' },
  { id: 'Wall Balls', label: 'Wall Balls' },
  { id: 'Kettlebells', label: 'Kettlebells' },
  { id: 'Pull-Up Bar', label: 'Pull-Up Bar' },
  { id: 'Treadmill', label: 'Treadmill' },
  { id: 'Rower', label: 'Rower' },
  { id: 'Assault Bike', label: 'Assault Bike' },
  { id: 'Sled', label: 'Sled' },
  { id: 'Weight Machines', label: 'Machines' },
];
