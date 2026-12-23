// Test-only loopback HTTPS transport. Never compiled into real entry.
import { createPrivateReader } from '../../../src/private-reader'
export default createPrivateReader(url=>url.protocol==='https:'&&url.hostname==='127.0.0.1')
