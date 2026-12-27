import { BUTTON } from './styles';

export default function Button({ variant = 'secondary', type = 'button', className = '', ...props }) {
  return <button type={type} className={`${BUTTON[variant]} ${className}`} {...props} />;
}
