import { useNavigate } from 'react-router-dom';
import { LandingPage as ClassicLanding } from '../components/landing/OldLanding';

export function LandingPage() {
  const navigate = useNavigate();
  return <ClassicLanding onEnter={() => navigate('/login')} />;
}
