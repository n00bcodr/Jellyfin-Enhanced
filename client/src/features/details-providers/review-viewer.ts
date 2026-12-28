/** Who reads the reviews. */
import { api } from './host';
import { bool, field, str } from './wire';

export interface Viewer { id: string; name: string | undefined; isAdmin: boolean }
/**
 * The viewer resolved fresh on every render, so an in-session login switch
 * cannot show admin controls to a non-admin (the server blocks it anyway).
 */
export async function fetchViewer(): Promise<Viewer> {
    const client = api();
    let user: unknown = null;
    try { user = client.getCurrentUser ? await client.getCurrentUser() : null; } catch { user = null; }
    return {
        id: str(field(user, 'Id')) || client.getCurrentUserId() || '',
        name: str(field(user, 'Name')),
        isAdmin: bool(field(field(user, 'Policy'), 'IsAdministrator')) === true
    };
}
