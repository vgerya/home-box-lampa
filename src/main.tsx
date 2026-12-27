import './ui/polyfills';
import './styles/app.css';
import { createCore } from './core';
import { createPlatform } from './platform';
import { mount } from './ui/app';

mount(createCore(createPlatform()), document.getElementById('app')!);
