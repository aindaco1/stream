# Let filmmakers choose where their films live

[Stream roadmap](../ROADMAP.md) · Proposed for a future release · Research checked December 13, 2026

**Keep Cloudflare R2 as the default. Add Amazon S3 first.** A filmmaker with an existing private library should be able to choose a film there, send a screening link and sell it without uploading a second copy. Start with reading existing films. Enable uploads separately once Stream can safely create, resume and remove its own files.

## Proposed setup for filmmakers

Today the hosted service connects only to Cloudflare R2. The controls below describe the proposed flow. For the current setup, see the [storage FAQ](https://streamyourfilm.com/faq#storage).

1. In **Settings → Storage**, choose **Connect storage**, pick a provider and follow its authorization flow. Ask for read access first. Explain the extra permission needed for uploads and thumbnails. Show which private bucket Stream verified and when.
2. In **Add a film**, show the current location beside the file picker. Offer **Change** when there’s more than one connection. For read-only storage, show **Choose an existing file** and explain how to enable uploads. Reuse the same picker for program opening and closing videos.
3. Make **Use for new films** explicit. Changing it leaves every existing film where it is. A program can include films in different locations. Its own thumbnail stays with its chosen storage. Show affected titles and outstanding access before disconnecting. Offer **Reconnect** or **Replace key** without changing the source.
4. Show Stream’s measured storage, read requests and data transferred where available. Distinguish those figures from the provider’s account-wide bill. Keep R2’s existing reporting and alerts. For an unsupported bill, show **Estimate unavailable** and a provider billing link. Never apply R2 allowances to another provider.

## Provider order

These are candidates. Each has to pass the same playback and upload checks independently.

| Provider | Why consider it | First test or decision |
| --- | --- | --- |
| [Cloudflare R2](https://developers.cloudflare.com/r2/pricing/) | Existing setup, account reporting and no internet egress charge | Establish baseline cost, first frame and seek times. Keep [R2 temporary credentials](https://developers.cloudflare.com/r2/api/s3/temporary-credentials/) in its adapter. |
| [Amazon S3 Standard](https://aws.amazon.com/s3/pricing/) | Existing libraries, scoped roles and documented [conditional reads and writes](https://docs.aws.amazon.com/AmazonS3/latest/userguide/conditional-requests.html) | Start with private general-purpose buckets and online objects in one region. Verify access renewal and quote outbound transfer before publishing. Defer archive tiers that need restoration. |
| [Backblaze B2](https://www.backblaze.com/docs/cloud-storage-s3-compatible-api) | A second S3-compatible option with [bucket-scoped keys](https://www.backblaze.com/docs/cloud-storage-s3-compatible-app-keys) | Check list permissions, conditional ranges and version handling. [Standard pay-as-you-go egress](https://www.backblaze.com/cloud-storage/pricing) includes up to 3× average monthly storage. Confirm actual billing on Stream’s network path. |
| [DigitalOcean Spaces](https://docs.digitalocean.com/products/spaces/reference/s3-compatibility/) | Supports multipart uploads and signed S3 requests | Test the regional origin, conditional completion and cleanup. The [included outbound allowance](https://docs.digitalocean.com/products/spaces/details/pricing/) is shared across buckets. |
| [Wasabi](https://wasabi.com/pricing/faq) | Some filmmakers already store masters here | Confirm the workload fits its egress policy first. Pay-as-you-go has a 1 TB minimum and 90-day storage duration. Repeated viewing can transfer much more than the stored library. |
| [Google Cloud Storage](https://docs.cloud.google.com/storage/docs/interoperability) and [Azure Blob](https://learn.microsoft.com/en-us/rest/api/storageservices/get-blob) | Worth adding when a filmmaker needs one | Test Google reads first. Its [XML multipart API](https://docs.cloud.google.com/storage/docs/multipart-uploads) lacks preconditions. Investigate native resumable uploads. Azure needs a separate [block upload and commit](https://learn.microsoft.com/en-us/rest/api/storageservices/put-block-list) implementation. |

**What could a screening cost?** If Stream retrieves 2 GB from storage for each of 100 plays, that’s 200 GB transferred. Ten buyers downloading a 5 GB original add 50 GB. With 20 GB of average monthly B2 storage and no other traffic, the standard 3× allowance covers 60 GB. The remaining 190 GB would cost **$1.90** at the [standard $0.01/GB rate](https://www.backblaze.com/cloud-storage/pricing). [Qualifying Cloudflare traffic](https://www.backblaze.com/docs/cloud-storage-integration-guides) could bring that to **$0**. Check whether Stream’s media container qualifies. [R2](https://developers.cloudflare.com/r2/pricing/) would charge $0 for the transfer. Storage and request charges are separate.

Use this as a test case for the estimate. Count bytes at the source, including seeking, retries, thumbnails and ZIP reads. A cached segment may need no new read. Compare the measured totals to a test bill before showing a dollar estimate. Date the rates and show region, billing period and assumptions.

## Storage at the studio

**Start with a NAS copy guide.** Test [Synology Cloud Sync](https://www.synology.com/en-us/dsm/feature/cloud_sync) and [TrueNAS Cloud Sync](https://www.truenas.com/docs/scale/dataprotection/cloudsynctasks/cloudsynctasksscreens/) with a supported private bucket. Copy finished exports one way, using a fresh filename per cut. Disable deletion propagation and avoid overwriting a published file. Verify size and checksum before selecting it in Stream. Shut down the NAS and finish a screening and purchase download. The filmmaker keeps the master locally and pays for a cloud copy.

**Offer direct self-hosting separately.** Try [Garage on TrueNAS](https://apps.truenas.com/catalog/garage_community/) and [Ceph Object Gateway](https://docs.ceph.com/en/latest/radosgw/s3/objectops/) in controlled installations. Record the exact version and supported operations against [Garage’s compatibility table](https://garagehq.deuxfleurs.fr/documentation/reference-manual/s3-compatibility/). For existing MinIO installations, evaluate [AIStor](https://docs.min.io/aistor/developers/s3-api-compatibility/) separately. The [community repository](https://github.com/minio/minio) is archived.

- Use only operator-approved HTTPS object endpoints with scoped credentials. Verify control, certificates and the destination at connection time. Enforce public destinations at the network boundary, including IPv6 and DNS changes. Reject redirects and access to internal networks, metadata and Stream’s store bridge. Follow [OWASP’s outbound request guidance](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html). Keep custom endpoints disabled where this can’t be enforced. Never ask a filmmaker to expose a NAS admin panel or file share.
- Measure sustained upstream bandwidth with concurrent viewers, seeking and a download. Rehearse a power outage, recovery, changed address and expired certificate. Start with private trials. Keep new sales off during a failed availability check, explain the outage and preserve existing access on recovery. Recommend the copy workflow when the studio cannot stay online.

## Build in small releases

### 1. Preserve existing libraries

First put the current R2 code behind a small set of storage operations. Route [setup and inspection](../src/setup.js), the picker and playback through it before adding credentials for another service. Run the existing R2 suite unchanged.

| Operation | What every adapter must prove |
| --- | --- |
| Verify and list | Confirm private access, paginate a permitted location and return the existing file picker format. |
| Open a source | Supply `head`, `read` and `stream`. Preserve the same revision from inspection through playback and download. |
| Upload, if enabled | Start, send parts, complete once, verify the result and abort or clean up only Stream’s own writes. |
| Manage artwork, if enabled | Read, create, replace and remove a thumbnail conditionally. A concurrent edit wins over a stale request. |
| Report costs, if enabled | Keep usage and billing authorization separate. One unavailable report must never block playback. |

Keep [the encrypted bucket records](../src/setup-store-core.js). Missing provider means R2. Preserve its current connection IDs byte for byte because they authenticate the encrypted credentials. Give new connections a stable owner-scoped ID and provider, account, region and bucket identity. Rotating credentials must keep that ID. Keep network calls outside synchronous database transactions.

Centralize connection comparison. Replace R2-specific comparisons in [file selection](../src/bucket-videos.js), [uploads](../src/film-upload.js), [playback](../src/public-films.js) and [program availability](../src/program-store.js). Preserve each connection, object key and revision in [program editions](../src/program-catalog.js) and [screenings](../src/screener-store.js). Read older snapshots without rewriting their hashes. Bind pending uploads and imports to their original destination. Block disconnect while a title, edition, active job or access grant depends on it.

### 2. Prove Amazon reads

Keep the [source interface](../src/source.js) for metadata, bounded reads and streamed downloads. Reuse SigV4 signing with provider-specific endpoint, region and addressing. Derive cloud hosts from validated settings. Keep the existing media sandbox, 10 GB per-file limit, private delivery and caption handling.

- Establish a dedicated Stream AWS identity that can assume authorized roles. Offer a reviewable [CloudFormation role template](https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-resource-iam-role.html) scoped to the selected bucket. Generate a [unique external ID](https://docs.aws.amazon.com/IAM/latest/UserGuide/id_roles_common-scenarios_third-party.html) per connection. Use [STS sessions](https://docs.aws.amazon.com/STS/latest/APIReference/API_AssumeRole.html), verify [bucket ownership](https://docs.aws.amazon.com/AmazonS3/latest/userguide/bucket-owner-condition.html) and [public access blocks](https://docs.aws.amazon.com/AmazonS3/latest/userguide/access-control-block-public-access.html). Keep long-lived AWS keys out of the filmmaker form. Refresh before expiry in the trusted service.
- Test paginated listing, Unicode keys, HEAD and [conditional byte ranges](https://docs.aws.amazon.com/AmazonS3/latest/API/API_GetObject.html). Verify status 206, ETag, exact range and length. Reject a changed original. Treat expired credentials, timeout and throttling as recoverable. Never substitute another file or issue public URLs. Verify a screening, rental, purchase and mixed-provider program ZIP with one S3 film and one R2 film.

### 3. Enable writes provider by provider

Keep [multipart uploads](../src/film-upload.js) and [thumbnail changes](../src/thumbnails.js) behind separate capability checks. Permit writes only to Stream-managed keys. Preserve 8 MiB parts, retries, final verification, cancellation and abandoned-upload cleanup. Treat provider ETags as opaque values, escape them for XML and keep separate integrity checks. The current part parser expects 32 hex digits. [S3 multipart tags](https://docs.aws.amazon.com/AmazonS3/latest/userguide/mpuoverview.html) cannot generally stand in for checksums.

Test [conditional creation and replacement](https://docs.aws.amazon.com/AmazonS3/latest/userguide/conditional-writes.html) and [conditional deletion](https://docs.aws.amazon.com/AmazonS3/latest/userguide/conditional-deletes.html) on disposable keys. Verify attempts against a changed object leave it intact. If an operation fails, leave that feature off. Route [Vimeo transfers](../src/vimeo-import.js) through the same permissions and cost checks when import becomes available.

### 4. Decide whether to enable each provider

- Extend [source](../test/source.test.js), [listing](../test/bucket-videos.test.js), [upload](../test/film-upload.test.js), [thumbnail](../test/thumbnails.test.js) and [program delivery](../test/program-delivery.test.js) tests. Run the same cases on disposable private buckets. Verify two owners cannot read each other’s files, even with matching names. Check both local SQLite and the [hosted store](../worker/sql-store.js) after restart.
- Measure startup, seeking, stalls, bytes, request counts and cost against R2 on the same short and feature film. Compare downloaded originals and ZIP entries byte for byte. Test a default switch, revoked role, replaced source and failed transfer. Verify previous purchases, watermarks, resume and screening limits.
- Before offering a new connection, revise setup, FAQ, estimates, privacy and subprocessor disclosures. [Agreement v3](../src/filmmaker-agreement.js) names Cloudflare. Prepare a new edition and preserve accepted versions. Roll back by closing new connections and writes while maintaining reads for existing viewers. Leave library migration and source deletion out of this release.
