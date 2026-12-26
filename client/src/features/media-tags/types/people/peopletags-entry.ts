import { mediaTagsContext } from '../../host';
import { followPeopleTags } from './people-live';
import { createPeopleTags } from './peopletags';

const ctx = mediaTagsContext();
createPeopleTags(ctx);
followPeopleTags(ctx);
