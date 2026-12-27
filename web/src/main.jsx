import { setNonce } from 'get-nonce';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './index.css';

setNonce(document.querySelector('meta[name=style-nonce]').content); // lets the dialog library add its one style tag
createRoot(document.getElementById('root')).render(<App />);
