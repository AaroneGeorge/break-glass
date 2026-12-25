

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
| bg_comet_verifier | Analyzed | 3 | 11 | 0 | 2 | 


Issues found:



- [Dynamic Storage](#dynamic-storage) (2 results) (Medium)

- [Unsafe Unwrap](#unsafe-unwrap) (7 results) (Medium)

- [Soroban Version](#soroban-version) (2 results) (Enhancement)

- [Dos Unbounded Operation](#dos-unbounded-operation) (2 results) (Medium)

- [Integer Overflow Or Underflow](#integer-overflow-or-underflow) (3 results) (Critical)



## Resource Management



### Dynamic Storage

**Impact:** Medium

**Issue:** Using dynamic types in instance or persistent storage can lead to unnecessary growth or storage-related vulnerabilities.

**Description:** Using dynamic types in instance or persistent storage can lead to unnecessary growth or storage-related vulnerabilities.

[**Learn More**](https://coinfabrik.github.io/scout-audit/docs/detectors/soroban/dynamic-storage)

#### Findings

| ID  | Package | File Location |
| --- | ------- | ------------- |
| 9 | contracts | [lib.rs:98:9 - 98:37](contracts/comet-verifier/src/lib.rs) |
| 10 | contracts | [lib.rs:99:9 - 99:39](contracts/comet-verifier/src/lib.rs) |



## Error Handling



### Unsafe Unwrap

**Impact:** Medium

**Issue:** Unsafe usage of `unwrap`

**Description:** This vulnerability class pertains to the inappropriate usage of the unwrap method in Rust, which is commonly employed for error handling. The unwrap method retrieves the inner value of an Option or Result, but if an error or None occurs, it triggers a panic and crashes the program.    

[**Learn More**](https://coinfabrik.github.io/scout-audit/docs/detectors/rust/unsafe-unwrap)

#### Findings

| ID  | Package | File Location |
| --- | ------- | ------------- |
| 6 | contracts | [lib.rs:67:25 - 67:51](contracts/comet-verifier/src/lib.rs) |
| 7 | contracts | [lib.rs:68:32 - 68:60](contracts/comet-verifier/src/lib.rs) |
| 8 | contracts | [lib.rs:69:29 - 69:58](contracts/comet-verifier/src/lib.rs) |
| 11 | contracts | [lib.rs:105:29 - 105:78](contracts/comet-verifier/src/lib.rs) |
| 12 | contracts | [lib.rs:110:27 - 110:77](contracts/comet-verifier/src/lib.rs) |
| 13 | contracts | [lib.rs:118:27 - 118:77](contracts/comet-verifier/src/lib.rs) |
| 14 | contracts | [lib.rs:125:9 - 125:59](contracts/comet-verifier/src/lib.rs) |



## Best Practices



### Soroban Version

**Impact:** Enhancement

**Issue:** Use the latest version of Soroban

**Description:** Using a older version of Soroban can be dangerous, as it may have bugs or security issues. Use the latest version available.

[**Learn More**](https://coinfabrik.github.io/scout-audit/docs/detectors/soroban/soroban-version)

#### Findings

| ID  | Package | File Location |
| --- | ------- | ------------- |
| 0 | contracts | [lib.rs:1:1 - 1:1](contracts/comet-verifier/src/lib.rs) |


### Storage Change Events

**Impact:** Enhancement

**Issue:** Consider emiting an event when storage is modified

**Description:** Emiting an event when storage changes is a good practice to make the contracts more transparent and usable to its clients and observers

[**Learn More**](https://coinfabrik.github.io/scout-audit/docs/detectors/soroban/storage-change-events)

#### Findings

| ID  | Package | File Location |
| --- | ------- | ------------- |
| 15 | contracts | [lib.rs:116:5 - 116:37](contracts/comet-verifier/src/lib.rs) |



## DoS



### Dos Unbounded Operation

**Impact:** Medium

**Issue:** In order to prevent a single transaction from consuming all the gas in a block, unbounded operations must be avoided

**Description:** In order to prevent a single transaction from consuming all the gas in a block, unbounded operations must be avoided. This includes loops that do not have a bounded number of iterations, and recursive calls.    

[**Learn More**](https://coinfabrik.github.io/scout-audit/docs/detectors/soroban/dos-unbounded-operation)

#### Findings

| ID  | Package | File Location |
| --- | ------- | ------------- |
| 3 | contracts | [lib.rs:59:5 - 61:6](contracts/comet-verifier/src/lib.rs) |
| 4 | contracts | [lib.rs:73:5 - 79:6](contracts/comet-verifier/src/lib.rs) |



## Arithmetic



### Integer Overflow Or Underflow

**Impact:** Critical

**Issue:** Potential for integer arithmetic overflow/underflow. Consider checked, wrapping or saturating arithmetic.

**Description:** An overflow/underflow is typically caught and generates an error. When it is not caught, the operation will result in an inexact result which could lead to serious problems.

[**Learn More**](https://coinfabrik.github.io/scout-audit/docs/detectors/soroban/integer-overflow-or-underflow)

#### Findings

| ID  | Package | File Location |
| --- | ------- | ------------- |
| 1 | contracts | [lib.rs:46:19 - 46:41](contracts/comet-verifier/src/lib.rs) |
| 2 | contracts | [lib.rs:50:18 - 50:25](contracts/comet-verifier/src/lib.rs) |
| 5 | contracts | [lib.rs:77:9 - 77:15](contracts/comet-verifier/src/lib.rs) |


