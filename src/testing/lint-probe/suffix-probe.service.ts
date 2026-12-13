import { Injectable } from "@angular/core";

/** Lint probe (#1389): a service class without `Service` fails nixe/service-class-suffix. */
@Injectable()
export class SuffixProbeStore {}
