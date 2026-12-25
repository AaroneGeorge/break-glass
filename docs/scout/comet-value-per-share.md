

# Scout Report - Src - 2026-12-25

## Summary

| <span style="color:green">Crate</span> | <span style="color:green">Status</span> | <span style="color:green">Critical</span> | <span style="color:green">Medium</span> | <span style="color:green">Minor</span> | <span style="color:green">Enhancement</span> | 
| - | - | - | - | - | - | 
| bg_verifier_comet | Analyzed | 3 | 14 | 0 | 2 | 


Issues found:



- [Dos Unbounded Operation](#dos-unbounded-operation) (2 results) (Medium)

- [Integer Overflow Or Underflow](#integer-overflow-or-underflow) (3 results) (Critical)

- [Soroban Version](#soroban-version) (2 results) (Enhancement)

- [Unsafe Unwrap](#unsafe-unwrap) (10 results) (Medium)

- [Dynamic Storage](#dynamic-storage) (2 results) (Medium)



## DoS



### Dos Unbounded Operation

**Impact:** Medium

**Issue:** In order to prevent a single transaction from consuming all the gas in a block, unbounded operations must be avoided

**Description:** In order to prevent a single transaction from consuming all the gas in a block, unbounded operations must be avoided. This includes loops that do not have a bounded number of iterations, and recursive calls.    

[**Learn More**](https://coinfabrik.github.io/scout-audit/docs/detectors/soroban/dos-unbounded-operation)

#### Findings

| ID  | Package | File Location |
| --- | ------- | ------------- |
| 3 | contracts | lib.rs:73:5 - 75:6 |
| 5 | contracts | lib.rs:87:5 - 93:6 |



## Arithmetic



### Integer Overflow Or Underflow

**Impact:** Critical

**Issue:** Potential for integer arithmetic overflow/underflow. Consider checked, wrapping or saturating arithmetic.

**Description:** An overflow/underflow is typically caught and generates an error. When it is not caught, the operation will result in an inexact result which could lead to serious problems.

[**Learn More**](https://coinfabrik.github.io/scout-audit/docs/detectors/soroban/integer-overflow-or-underflow)

#### Findings

| ID  | Package | File Location |
| --- | ------- | ------------- |
| 1 | contracts | lib.rs:60:19 - 60:41 |
| 2 | contracts | lib.rs:64:18 - 64:25 |
| 4 | contracts | lib.rs:91:9 - 91:15 |



## Best Practices



### Soroban Version

**Impact:** Enhancement

**Issue:** Use the latest version of Soroban

**Description:** Using a older version of Soroban can be dangerous, as it may have bugs or security issues. Use the latest version available.

[**Learn More**](https://coinfabrik.github.io/scout-audit/docs/detectors/soroban/soroban-version)

#### Findings

| ID  | Package | File Location |
| --- | ------- | ------------- |
| 0 | contracts | lib.rs:1:1 - 1:1 |


### Storage Change Events

**Impact:** Enhancement

**Issue:** Consider emiting an event when storage is modified

**Description:** Emiting an event when storage changes is a good practice to make the contracts more transparent and usable to its clients and observers

[**Learn More**](https://coinfabrik.github.io/scout-audit/docs/detectors/soroban/storage-change-events)

#### Findings

| ID  | Package | File Location |
| --- | ------- | ------------- |
| 18 | contracts | lib.rs:136:5 - 136:37 |



## Error Handling



### Unsafe Unwrap

**Impact:** Medium

**Issue:** Unsafe usage of `unwrap`

**Description:** This vulnerability class pertains to the inappropriate usage of the unwrap method in Rust, which is commonly employed for error handling. The unwrap method retrieves the inner value of an Option or Result, but if an error or None occurs, it triggers a panic and crashes the program.    

[**Learn More**](https://coinfabrik.github.io/scout-audit/docs/detectors/rust/unsafe-unwrap)

#### Findings

| ID  | Package | File Location |
| --- | ------- | ------------- |
| 6 | contracts | lib.rs:81:25 - 81:51 |
| 7 | contracts | lib.rs:82:32 - 82:60 |
| 8 | contracts | lib.rs:83:29 - 83:58 |
| 11 | contracts | lib.rs:125:29 - 125:78 |
| 12 | contracts | lib.rs:130:27 - 130:77 |
| 13 | contracts | lib.rs:138:27 - 138:77 |
| 14 | contracts | lib.rs:145:9 - 145:59 |
| 15 | contracts | lib.rs:149:9 - 149:58 |
| 16 | contracts | lib.rs:153:9 - 153:60 |
| 17 | contracts | lib.rs:157:9 - 157:61 |



## Resource Management



### Dynamic Storage

**Impact:** Medium

**Issue:** Using dynamic types in instance or persistent storage can lead to unnecessary growth or storage-related vulnerabilities.

**Description:** Using dynamic types in instance or persistent storage can lead to unnecessary growth or storage-related vulnerabilities.

[**Learn More**](https://coinfabrik.github.io/scout-audit/docs/detectors/soroban/dynamic-storage)

#### Findings

| ID  | Package | File Location |
| --- | ------- | ------------- |
| 9 | contracts | lib.rs:117:9 - 117:37 |
| 10 | contracts | lib.rs:118:9 - 118:39 |


