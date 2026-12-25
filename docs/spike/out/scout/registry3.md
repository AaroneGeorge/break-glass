

<style>
.markdown-body table {min-width: 100%;width: 100%;display: table;}
thead {min-width: 100%;width: 100%;}
th {min-width: 60%;width: 60%;}
th:last-child {min-width: 20%;width: 20%;}
th:first-child {min-width: 20%;width: 20%;}
</style>



# Scout Report - Spike Bg - 2026-12-20

## Summary

| <span style="color:green">Crate</span> | <span style="color:green">Status</span> | <span style="color:green">Critical</span> | <span style="color:green">Medium</span> | <span style="color:green">Minor</span> | <span style="color:green">Enhancement</span> | 
| - | - | - | - | - | - | 
| bg_registry3 | Analyzed | 2 | 10 | 0 | 11 | 


Issues found:



- [Soroban Version](#soroban-version) (14 results) (Enhancement)

- [Unsafe Unwrap](#unsafe-unwrap) (7 results) (Medium)

- [Integer Overflow Or Underflow](#integer-overflow-or-underflow) (2 results) (Critical)



## Best Practices



### Soroban Version

**Impact:** Enhancement

**Issue:** Use the latest version of Soroban

**Description:** Using a older version of Soroban can be dangerous, as it may have bugs or security issues. Use the latest version available.

[**Learn More**](https://coinfabrik.github.io/scout-audit/docs/detectors/soroban/soroban-version)

#### Findings

| ID  | Package | File Location |
| --- | ------- | ------------- |
| 0 | contracts | [lib.rs:1:1 - 1:1](contracts/registry3/src/lib.rs) |


### Ineffective Extend Ttl

**Impact:** Medium

**Issue:** extend_ttl called with identical or smaller TTL arguments keeps refreshing the entry without enforcing expiration

**Description:** Soroban's extend_ttl can only increase an entry's lifetime. When both TTL parameters refer to the same binding, or the new TTL is smaller than the threshold, the call will run on every access making it ineffective

[**Learn More**](https://coinfabrik.github.io/scout-audit/docs/detectors/soroban/ineffective-extend-ttl)

#### Findings

| ID  | Package | File Location |
| --- | ------- | ------------- |
| 8 | contracts | [lib.rs:530:11 - 530:57](contracts/registry3/src/lib.rs) |


### Avoid Vec Map Input

**Impact:** Medium

**Issue:** Avoid accepting soroban_sdk::Vec or Map parameters without validating their contents.

**Description:** Soroban Vec and Map<K, V> parameters arrive as raw Val values. Validate or normalize every element before storing or reusing them so a bad conversion does not halt contract execution.

[**Learn More**](https://coinfabrik.github.io/scout-audit/docs/detectors/soroban/avoid-vec-map-input)

#### Findings

| ID  | Package | File Location |
| --- | ------- | ------------- |
| 11 | contracts | [lib.rs:386:9 - 386:26](contracts/registry3/src/lib.rs) |
| 12 | contracts | [lib.rs:387:9 - 387:28](contracts/registry3/src/lib.rs) |


### Storage Change Events

**Impact:** Enhancement

**Issue:** Consider emiting an event when storage is modified

**Description:** Emiting an event when storage changes is a good practice to make the contracts more transparent and usable to its clients and observers

[**Learn More**](https://coinfabrik.github.io/scout-audit/docs/detectors/soroban/storage-change-events)

#### Findings

| ID  | Package | File Location |
| --- | ------- | ------------- |
| 13 | contracts | [lib.rs:382:5 - 390:17](contracts/registry3/src/lib.rs) |
| 14 | contracts | [lib.rs:522:5 - 522:53](contracts/registry3/src/lib.rs) |
| 15 | contracts | [lib.rs:475:5 - 475:60](contracts/registry3/src/lib.rs) |
| 16 | contracts | [lib.rs:548:5 - 548:82](contracts/registry3/src/lib.rs) |
| 17 | contracts | [lib.rs:404:5 - 404:111](contracts/registry3/src/lib.rs) |
| 18 | contracts | [lib.rs:487:5 - 487:53](contracts/registry3/src/lib.rs) |
| 19 | contracts | [lib.rs:535:5 - 535:108](contracts/registry3/src/lib.rs) |
| 20 | contracts | [lib.rs:577:5 - 577:107](contracts/registry3/src/lib.rs) |
| 21 | contracts | [lib.rs:511:5 - 511:91](contracts/registry3/src/lib.rs) |
| 22 | contracts | [lib.rs:603:5 - 603:51](contracts/registry3/src/lib.rs) |



## Error Handling



### Unsafe Unwrap

**Impact:** Medium

**Issue:** Unsafe usage of `unwrap`

**Description:** This vulnerability class pertains to the inappropriate usage of the unwrap method in Rust, which is commonly employed for error handling. The unwrap method retrieves the inner value of an Option or Result, but if an error or None occurs, it triggers a panic and crashes the program.    

[**Learn More**](https://coinfabrik.github.io/scout-audit/docs/detectors/rust/unsafe-unwrap)

#### Findings

| ID  | Package | File Location |
| --- | ------- | ------------- |
| 1 | contracts | [lib.rs:227:31 - 227:97](contracts/registry3/src/lib.rs) |
| 4 | contracts | [lib.rs:392:32 - 392:63](contracts/registry3/src/lib.rs) |
| 5 | contracts | [lib.rs:393:27 - 393:56](contracts/registry3/src/lib.rs) |
| 6 | contracts | [lib.rs:430:42 - 430:73](contracts/registry3/src/lib.rs) |
| 7 | contracts | [lib.rs:440:33 - 440:63](contracts/registry3/src/lib.rs) |
| 9 | contracts | [lib.rs:633:9 - 633:62](contracts/registry3/src/lib.rs) |
| 10 | contracts | [lib.rs:637:9 - 637:61](contracts/registry3/src/lib.rs) |



## Arithmetic



### Integer Overflow Or Underflow

**Impact:** Critical

**Issue:** Potential for integer arithmetic overflow/underflow. Consider checked, wrapping or saturating arithmetic.

**Description:** An overflow/underflow is typically caught and generates an error. When it is not caught, the operation will result in an inexact result which could lead to serious problems.

[**Learn More**](https://coinfabrik.github.io/scout-audit/docs/detectors/soroban/integer-overflow-or-underflow)

#### Findings

| ID  | Package | File Location |
| --- | ------- | ------------- |
| 2 | contracts | [lib.rs:301:13 - 301:33](contracts/registry3/src/lib.rs) |
| 3 | contracts | [lib.rs:365:8 - 365:33](contracts/registry3/src/lib.rs) |


