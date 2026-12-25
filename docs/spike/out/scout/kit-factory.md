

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
| bg_kit_factory | Analyzed | 1 | 4 | 0 | 2 | 


Issues found:



- [Incorrect Exponentiation](#incorrect-exponentiation) (1 results) (Critical)

- [Soroban Version](#soroban-version) (2 results) (Enhancement)

- [Unsafe Unwrap](#unsafe-unwrap) (4 results) (Medium)



## Arithmetic



### Incorrect Exponentiation

**Impact:** Critical

**Issue:** '^' It is not an exponential operator. It is a bitwise XOR.

**Description:** '^' It is not an exponential operator. It is a bitwise XOR.

[**Learn More**](https://coinfabrik.github.io/scout-audit/docs/detectors/rust/incorrect-exponentiation)

#### Findings

| ID  | Package | File Location |
| --- | ------- | ------------- |
| 5 | contracts | [lib.rs:67:9 - 67:20](contracts/kit-factory/src/lib.rs) |



## Best Practices



### Soroban Version

**Impact:** Enhancement

**Issue:** Use the latest version of Soroban

**Description:** Using a older version of Soroban can be dangerous, as it may have bugs or security issues. Use the latest version available.

[**Learn More**](https://coinfabrik.github.io/scout-audit/docs/detectors/soroban/soroban-version)

#### Findings

| ID  | Package | File Location |
| --- | ------- | ------------- |
| 0 | contracts | [lib.rs:1:1 - 1:1](contracts/kit-factory/src/lib.rs) |


### Storage Change Events

**Impact:** Enhancement

**Issue:** Consider emiting an event when storage is modified

**Description:** Emiting an event when storage changes is a good practice to make the contracts more transparent and usable to its clients and observers

[**Learn More**](https://coinfabrik.github.io/scout-audit/docs/detectors/soroban/storage-change-events)

#### Findings

| ID  | Package | File Location |
| --- | ------- | ------------- |
| 6 | contracts | [lib.rs:54:5 - 54:76](contracts/kit-factory/src/lib.rs) |



## Error Handling



### Unsafe Unwrap

**Impact:** Medium

**Issue:** Unsafe usage of `unwrap`

**Description:** This vulnerability class pertains to the inappropriate usage of the unwrap method in Rust, which is commonly employed for error handling. The unwrap method retrieves the inner value of an Option or Result, but if an error or None occurs, it triggers a panic and crashes the program.    

[**Learn More**](https://coinfabrik.github.io/scout-audit/docs/detectors/rust/unsafe-unwrap)

#### Findings

| ID  | Package | File Location |
| --- | ------- | ------------- |
| 1 | contracts | [lib.rs:57:40 - 57:73](contracts/kit-factory/src/lib.rs) |
| 2 | contracts | [lib.rs:58:41 - 58:75](contracts/kit-factory/src/lib.rs) |
| 3 | contracts | [lib.rs:59:38 - 59:69](contracts/kit-factory/src/lib.rs) |
| 4 | contracts | [lib.rs:60:33 - 60:63](contracts/kit-factory/src/lib.rs) |


