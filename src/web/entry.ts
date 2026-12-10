// The web renderer's entry: the shim first (ES modules run in import order), then the renderer as the desktop builds it.
import './install';
import '../renderer/main';
import { showSessionBar } from './session-bar';
import { installPhone } from './phone';
import './phone.css';
void showSessionBar();
installPhone();
