import { createThemer } from './themer';
import { bridge, type ThemeBridge } from './host';
const JE = bridge<ThemeBridge>();
if (!JE.themer) JE.themer = createThemer(JE);
