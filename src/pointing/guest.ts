// Who the server treats as a guest: a connection whose own id is not a browser-made UUID (it gets a guest id instead). The board
// asks this about the viewer's own id only; the id itself goes no further than this answer.
import { isUuid } from '../../shared/member';

export const isGuestId = (id: string): boolean => !isUuid(id);
