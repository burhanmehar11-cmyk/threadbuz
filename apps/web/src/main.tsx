import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/index.css';
import './lib/prefs.ts';
import { App } from './App.tsx';
import { listenForInstall } from './lib/install.ts';

listenForInstall();

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
