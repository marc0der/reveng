package com.example.orders.repository;

import com.example.orders.domain.PurchaseOrder;
import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;

public interface PurchaseOrderRepository extends JpaRepository<PurchaseOrder, Long> {

    List<PurchaseOrder> findAllByOrderByOrderNumber();

    List<PurchaseOrder> findByStatusOrderByOrderNumber(String status);
}
