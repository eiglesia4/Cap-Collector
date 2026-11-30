// Route → screen table of the shell (CAP-21). Screens without their story yet render a placeholder.
import type { Screen } from '../context.js';
import type { RouteName } from '../router/routes.js';
import { AboutScreen } from './about-screen.js';
import { AlbumLayoutScreen } from './album-layout-screen.js';
import { AlbumSheetScreen } from './album-sheet-screen.js';
import { AlbumsScreen } from './albums-screen.js';
import { BatchScreen } from './batch-screen.js';
import { BatchSummaryScreen } from './batch-summary-screen.js';
import { CapDetailScreen } from './cap-detail-screen.js';
import { EditCapScreen, NewCapScreen, ScanReviewScreen } from './cap-form-screen.js';
import { CollectionScreen } from './collection-screen.js';
import { ExchangeScreen } from './exchange-screen.js';
import { placeholderScreen } from './placeholder-screen.js';
import { PrintScreen } from './print-screen.js';
import { ScanDuplicateScreen } from './scan-duplicate-screen.js';
import { ReidentifyScreen } from './reidentify-screen.js';
import { ScanScreen } from './scan-screen.js';
import { SettingsScreen } from './settings-screen.js';
import { SignInScreen } from './sign-in-screen.js';
import { StatsScreen } from './stats-screen.js';
import { TrayAdjustScreen } from './tray-adjust-screen.js';

export const SCREENS: Readonly<Record<RouteName, Screen>> = {
  collection: CollectionScreen,
  scan: ScanScreen,
  wishlist: placeholderScreen('wishlist.title', 'wishlist.placeholder'),
  stats: StatsScreen,
  capDetail: CapDetailScreen,
  capEdit: EditCapScreen,
  capReidentify: ReidentifyScreen,
  newCap: NewCapScreen,
  scanDuplicate: ScanDuplicateScreen,
  scanReview: ScanReviewScreen,
  scanBatch: BatchScreen,
  scanBatchAdjust: TrayAdjustScreen,
  scanBatchSummary: BatchSummaryScreen,
  albums: AlbumsScreen,
  albumSheet: AlbumSheetScreen,
  albumPrint: PrintScreen,
  albumLayout: AlbumLayoutScreen,
  exchange: ExchangeScreen,
  settings: SettingsScreen,
  about: AboutScreen,
  signIn: SignInScreen,
};
